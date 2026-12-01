import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { FAITHFUL_CHANGE, MEANING_SLIPS } from "./fixtures/meaningSlips";
import { assessSafety } from "./styleGuards";
import { buildFaithfulnessPrompt, buildStyleJudgePrompt, extractJson, FAITHFULNESS_KINDS, parseFaithfulness, parseStyleJudge, styleJudgeExemplars } from "./styleJudges";
import { repairSentences, revertSentences } from "./styleRepair";
import { transformWithProfile } from "./styleTransformer";

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" });

afterEach(() => { vi.restoreAllMocks(); });

describe("faithfulness judge: prompt and parser", () => {
  it("numbers both passages and names every kind of change it must look for", () => {
    const prompt = buildFaithfulnessPrompt(["First source sentence.", "Second source sentence."], ["Only rewrite sentence."]);
    expect(prompt.startsWith("FAITHFULNESS CHECK")).toBe(true);
    expect(prompt).toContain("<source>\n1. First source sentence.\n2. Second source sentence.\n</source>");
    expect(prompt).toContain("<rewrite>\n1. Only rewrite sentence.\n</rewrite>");
    for (const kind of FAITHFULNESS_KINDS) expect(prompt).toContain(`"${kind}"`);
    for (const phrase of ["states something the source does not state", "who does what to whom", "stronger, weaker, more certain", "such as", "adds or removes a cause", "leaves out something the source says"]) expect(prompt).toContain(phrase);
    expect(prompt).toContain('{"flags":[');
  });

  it("reads strict JSON into zero-based sentence indices", () => {
    expect(parseFaithfulness('{"flags":[{"output":2,"source":1,"kind":"agent"},{"output":null,"source":3,"kind":"dropped"}]}', 4, 4)).toEqual({ flags: [{ output: 1, source: 0, kind: "agent" }, { output: undefined, source: 2, kind: "dropped" }] });
    expect(parseFaithfulness('{"flags":[]}', 4, 4)).toEqual({ flags: [] });
    // Seen live: with nothing to flag the model sometimes replies with an empty object or an empty list.
    expect(parseFaithfulness("{}", 4, 4)).toEqual({ flags: [] });
    expect(parseFaithfulness("[]", 4, 4)).toEqual({ flags: [] });
  });

  it("tolerates code fences, surrounding prose, a bare array, string numbers and other key names", () => {
    expect(parseFaithfulness('Here is my assessment:\n```json\n{"flags":[{"output":"3","kind":"STRENGTH"}]}\n```\nLet me know if you need more.', 4, 4)).toEqual({ flags: [{ output: 2, source: undefined, kind: "strength" }] });
    expect(parseFaithfulness('[{"sentence":1,"type":"examples"}]', 4, 4)).toEqual({ flags: [{ output: 0, source: undefined, kind: "examples" }] });
    expect(parseFaithfulness('{"flags":[{"output_sentence":2,"source_sentence":2,"kind":"something new"}]}', 4, 4)).toEqual({ flags: [{ output: 1, source: 1, kind: "other" }] });
    expect(extractJson('The answer is {"a":"has a } brace and a \\" quote","b":[1,2]} as requested.')).toEqual({ a: 'has a } brace and a " quote', b: [1, 2] });
  });

  it("drops flags that point outside the passage and merges repeats", () => {
    expect(parseFaithfulness('{"flags":[{"output":9,"kind":"agent"},{"output":0,"kind":"agent"},{"output":-1,"kind":"agent"},{"output":2,"kind":"agent"},{"output":2,"kind":"strength"},{"note":"no number"},"junk",null]}', 4, 4)).toEqual({ flags: [{ output: 1, source: undefined, kind: "agent" }] });
  });

  it("returns nothing, never a pass, for a reply it cannot read", () => {
    for (const reply of ["", "The rewrite looks faithful to me.", '{"flags": "none"}', '{"verdict":"ok"}', '{"flags":[{"output":1,"kind":"agent"}', "42"]) expect(parseFaithfulness(reply, 4, 4), reply).toBeUndefined();
  });
});

describe("style judge: prompt and parser", () => {
  it("shows the writer's examples and two unlabelled texts", () => {
    const exemplars = styleJudgeExemplars("The policy should therefore improve delivery.", fingerprint);
    expect(exemplars.length).toBeGreaterThan(0);
    expect(exemplars.join(" ").split(/\s+/).length).toBeLessThanOrEqual(470);
    const prompt = buildStyleJudgePrompt(exemplars, "First text.", "Second text.");
    expect(prompt.startsWith("STYLE JUDGE")).toBe(true);
    expect(prompt).toContain("<text_a>\nFirst text.\n</text_a>");
    expect(prompt).toContain("<text_b>\nSecond text.\n</text_b>");
    expect(prompt).toContain("Ignore the topic");
    expect(prompt).toContain("active or passive voice");
    expect(prompt).not.toMatch(/\b(?:source|rewrite|original|candidate)\b/i);
    expect(styleJudgeExemplars("Anything.", undefined)).toEqual([]);
  });

  it("reads a choice and a confidence", () => {
    expect(parseStyleJudge('{"closer":"A","confidence":0.82}')).toEqual({ choice: "A", confidence: .82 });
    expect(parseStyleJudge('```json\n{"closer":"b","confidence":"70%"}\n```')).toEqual({ choice: "B", confidence: .7 });
    expect(parseStyleJudge('{"closer":"Text B","confidence":85}')).toEqual({ choice: "B", confidence: .85 });
    expect(parseStyleJudge('{"winner":"tie","confidence":0.5}')).toEqual({ choice: "tie", confidence: .5 });
    expect(parseStyleJudge('{"closer":"A"}')).toEqual({ choice: "A", confidence: .5 });
    expect(parseStyleJudge('{"closer":"A","confidence":7}')).toEqual({ choice: "A", confidence: .07 });
  });

  it("returns nothing for a reply it cannot read", () => {
    for (const reply of ["", "A", "Text A is closer.", '{"closer":"C","confidence":0.9}', '["A",0.9]', '{"confidence":0.9}']) expect(parseStyleJudge(reply), reply).toBeUndefined();
  });
});

describe("reverting named sentences", () => {
  const source = "The council will publish the results in June. The team met the agreed threshold in every district. Costs such as fuel and storage are rising.";
  const candidate = "In June the council will publish the results. The team met the threshold in every district. The costs, which are fuel and storage, are rising.";

  it("puts back only the flagged sentences", () => {
    expect(repairSentences(candidate)).toHaveLength(3);
    expect(revertSentences(source, candidate, [1])).toEqual({ text: "In June the council will publish the results. The team met the agreed threshold in every district. The costs, which are fuel and storage, are rising.", revertedSentences: 1 });
    expect(revertSentences(source, candidate, [1, 2]).text).toBe("In June the council will publish the results. The team met the agreed threshold in every district. Costs such as fuel and storage are rising.");
    expect(revertSentences(source, candidate, [0, 1, 2]).text).toBe(source);
  });

  it("accepts a source sentence number for dropped content and ignores numbers out of range", () => {
    expect(revertSentences(source, candidate, [], [2]).text).toContain("Costs such as fuel and storage are rising.");
    expect(revertSentences(source, candidate, [7], [9])).toEqual({ text: candidate, revertedSentences: 0 });
  });
});

describe("the six meaning slips", () => {
  const deterministic = (slip: typeof MEANING_SLIPS[number]) => !assessSafety(slip.source, slip.slipped, { writerPassiveShare: .1 }).valid;

  it("shows which slips the deterministic gates catch and which only a reader can", () => {
    const caught = MEANING_SLIPS.filter(deterministic).map((slip) => slip.name);
    expect(caught).toEqual(["an agent swapped by a passive", "an added causal link", "a label fused into its sentence"]);
    // The other three keep every number, name and modal, and read smoothly.
    expect(MEANING_SLIPS.filter((slip) => !deterministic(slip)).map((slip) => slip.name)).toEqual(["an offer turned into something that happens", "examples turned into an exhaustive list", "a dropped qualifier"]);
    expect(assessSafety(FAITHFUL_CHANGE.source, FAITHFUL_CHANGE.rewritten).valid).toBe(true);
  });

  it("returns none of them: the gates revert what they can see, the faithfulness judge the rest, and the faithful change survives", async () => {
    const source = [FAITHFUL_CHANGE.source, ...MEANING_SLIPS.slice(0, 5).map((slip) => slip.source)].join(" ");
    const rewrite = [FAITHFUL_CHANGE.rewritten, ...MEANING_SLIPS.slice(0, 5).map((slip) => slip.slipped)].join(" ");
    const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
    const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
    // The judge stand-in flags the rewrite sentences that carry a slip, as a careful reader would.
    const judge = (prompt: string) => JSON.stringify({ flags: tagged(prompt, "rewrite").split("\n").flatMap((line) => { const slip = MEANING_SLIPS.find((item) => item.marker.test(line)); return slip ? [{ output: Number(line.match(/^(\d+)\./)![1]), source: null, kind: slip.kind }] : []; }) });
    const run = vi.fn(async (_model: string, options: unknown) => {
      const prompt = promptOf(options);
      return { response: prompt.startsWith("PASS 1") ? rewrite : prompt.startsWith("PASS 2") ? tagged(prompt, "current_draft") : prompt.startsWith("FAITHFULNESS CHECK") ? judge(prompt) : '{"closer":"A","confidence":0.8}' };
    });
    const result = await transformWithProfile({ run } as unknown as Ai, source, profile, fingerprint, { random: () => 0 });
    for (const slip of MEANING_SLIPS.slice(0, 5)) { expect(result.transformed, slip.name).not.toMatch(slip.marker); expect(result.transformed, slip.name).toContain(slip.source); }
    expect(result.transformed).toContain(FAITHFUL_CHANGE.rewritten);
    // Six of the seven sentences are back at their source wording, so the section is close to source.
    expect(result.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "MOSTLY_VERBATIM", faithfulness: { status: "checked", flagged: 4, kinds: ["agent", "new_assertion", "examples", "cause_condition_qualifier"] } });
    // One passive among seven sentences is within this writer's habit, so the
    // voice gate lets it through here and the judge is what catches the swapped agent.
    expect(result.diagnostics.sections[0]!.attempts.map((attempt) => attempt.attempt)).toEqual(["structural", "structural-repaired", "voice", "faithfulness-repaired"]);
  });

  it("keeps a fused label out through the form gates alone", async () => {
    const slip = MEANING_SLIPS[5]!;
    const source = `${slip.source}\n\nCost: Make unit price a fixed limit from the first day.`;
    const run = vi.fn(async (_model: string, options: unknown) => {
      const prompt = (options as { messages: Array<{ content: string }> }).messages[1]!.content;
      return { response: prompt.startsWith("PASS 1") ? source.replace(slip.source, slip.slipped) : prompt.startsWith("PASS 2") ? prompt.match(/<current_draft>\n([\s\S]*?)\n<\/current_draft>/)![1]! : '{"flags":[]}' };
    });
    const result = await transformWithProfile({ run } as unknown as Ai, source, profile, fingerprint);
    expect(result.transformed).toBe(source);
    expect(result.sections[0]!.outcome).not.toBe("transformed");
  });
});
