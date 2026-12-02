import { afterEach, describe, expect, it, vi } from "vitest";
import type { RevisionPair, StyleChecklist, StyleFingerprint, StylePreference, TransferPair, WriterProfile, WritingSample, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint, seededShuffle, seedOf } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { MEMO_BLANK_LINES, recastMemo } from "./fixtures/memoBenchmark";
import { FORMAL_PROSE, FORMAL_SAMPLE } from "./fixtures/writerSamples";
import { buildConditionPrompt, charNgramOverlap, CONDITIONS, DEFAULT_HELD_OUT_SEED, functionWordSimilarity, heldOutByCondition, splitBySession } from "./heldOut";
import { buildChecklistPrompt, CHECKLIST_FIELDS, CHECKLIST_RULES, checklistBlock, checklistEvidence, currentChecklist, parseChecklist, scoringCriteria } from "./styleChecklist";
import { parseSelfScore, preferencesBlock, selfCheck } from "./stylePrompts";
import { transformWithProfile } from "./styleTransformer";

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const transcript = "so the main thing is the branch is not failing because it is doing a different job so we counted heads three times and nobody had asked the readers ".repeat(12);
const spokenSample: WritingSample = { id: "talk", register: "informal", kind: "spoken", text: transcript, createdAt: "2026-02-02" };
const evidence = checklistEvidence(sessions, [FORMAL_SAMPLE, spokenSample]);
// Quotations that really are in the writer's prose, and the entries a careful model would return for them.
const q = (start: string, words: number) => { const at = FORMAL_PROSE.indexOf(start); return FORMAL_PROSE.slice(at).split(/\s+/).slice(0, words).join(" "); };
const grounded = [
  { field: "linking", statement: "Joins a reason to its claim with a comma and \"because\" or \"which\".", evidence: [q("because a branch that serves", 8), q("which is why they dominate", 7)] },
  { field: "qualification", statement: "Concedes the other side in a short sentence before answering it.", evidence: [q("There is something in that", 6), q("None of this is expensive", 5)] },
  { field: "openings", statement: "Opens with the subject and keeps the verb close to it.", evidence: [q("A town library is judged", 6), q("The review should therefore be", 6)] },
  { field: "connectives_used", statement: "Links points in speech with \"so\" and \"because\".", evidence: ["so we counted heads three times", "because it is doing a different job"], fromSpeech: true },
];
const checklist: StyleChecklist = { corpusKey: evidence.key, rules: CHECKLIST_RULES, createdAt: "2026-12-02", entries: parseChecklist(JSON.stringify({ entries: grounded }), evidence)! };
const base: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE, spokenSample]);
const withChecklist: StyleFingerprint = { ...base, styleChecklist: checklist };
const preferences: StylePreference[] = [{ statement: "prefers \"use\" where the text had \"utilise\"", count: 4, postEdits: 2 }, { statement: "prefers an active verb where the text had a passive one", count: 3, postEdits: 0 }];

const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
function recorder(voice: (draft: string, prompt: string) => string = (draft) => draft) {
  const prompts: string[] = [];
  const run = vi.fn(async (_model: string, options: unknown) => { const prompt = promptOf(options); prompts.push(prompt); return { response: prompt.startsWith("PASS 1") ? recastMemo(tagged(prompt, "passage")) : prompt.startsWith("PASS 2") ? voice(tagged(prompt, "current_draft"), prompt) : prompt.startsWith("FAITHFULNESS CHECK") ? '{"flags":[]}' : '{"closer":"A","confidence":0.8}' }; });
  return { ai: { run } as unknown as Ai, run, prompts, pass2: () => prompts.filter((prompt) => prompt.startsWith("PASS 2")) };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("the style checklist", () => {
  it("asks for a fixed schema with at least two exact quotations for every entry", () => {
    const prompt = buildChecklistPrompt(evidence);
    for (const field of CHECKLIST_FIELDS) expect(prompt).toContain(`"${field}"`);
    expect(CHECKLIST_FIELDS).toEqual(["openings", "linking", "qualification", "connectives_used", "connectives_avoided", "progression", "words", "punctuation", "avoid"]);
    for (const rule of ["MUST quote at least two instances from the writing, copied exactly", "An empty field is correct. An unsupported entry is wrong.", "Never invent or tidy a quotation.", "No inferences about personality, identity, demographics, emotion or psychology.", "Nothing about topics"]) expect(prompt).toContain(rule);
    expect(prompt).toContain('It may supply evidence for "connectives_used" and "words" only');
    expect(buildChecklistPrompt({ written: evidence.written, spoken: "" })).not.toContain("<speech>");
  });

  it("keeps an entry only when its quotations are really in the writer's text", () => {
    expect(checklist.entries.map((entry) => entry.field)).toEqual(["openings", "linking", "qualification", "connectives_used"]);
    const invented = parseChecklist(JSON.stringify({ entries: [
      { field: "linking", statement: "Joins clauses with a semicolon.", evidence: ["the council met; the plan passed", "nobody objected; the vote was taken"] },
      { field: "openings", statement: "Opens with the subject.", evidence: [q("A town library is judged", 6), "a sentence the writer never wrote at all"] },
      { field: "words", statement: "Prefers the plain word.", evidence: [q("None of this is expensive", 5)] },
      { field: "humour", statement: "Makes a joke first.", evidence: [q("A town library is judged", 6), q("The review should therefore be", 6)] },
      { field: "qualification", statement: "Sounds confident and shows an anxious personality.", evidence: [q("There is something in that", 6), q("None of this is expensive", 5)] },
    ] }), evidence);
    // Two invented quotations, one real and one invented, a single quotation, an unknown field, and a personal trait: nothing is kept.
    expect(invented).toEqual([]);
  });

  it("lets speech fill connectives and word-level preferences only", () => {
    const speech = { statement: "Says it in speech.", evidence: ["so we counted heads three times", "because it is doing a different job"], fromSpeech: true };
    const parsed = parseChecklist(JSON.stringify({ entries: [{ field: "openings", ...speech }, { field: "linking", ...speech }, { field: "punctuation", ...speech }, { field: "words", ...speech }] }), evidence)!;
    expect(parsed.map((entry) => entry.field)).toEqual(["words"]);
    expect(parsed[0]!.fromSpeech).toBe(true);
    // A quotation from speech does not count as written evidence.
    expect(parseChecklist(JSON.stringify({ entries: [{ field: "linking", statement: "Links with so.", evidence: speech.evidence }] }), evidence)).toEqual([]);
  });

  it("returns nothing for a reply it cannot read, and an empty checklist for one with no grounded entry", () => {
    for (const raw of ["", "The writer is clear and direct.", '{"entries":"none"}', '{"entries":[{"field":"openings"']) expect(parseChecklist(raw, evidence), raw).toBeUndefined();
    expect(parseChecklist('{"entries":[]}', evidence)).toEqual([]);
  });

  it("is built with one call when the written corpus changes and reused otherwise, and logs no evidence", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = vi.fn(async () => ({ response: JSON.stringify({ entries: grounded }), usage: { neurons: 44 } }));
    const first = await currentChecklist({ run } as unknown as Ai, sessions, [FORMAL_SAMPLE, spokenSample], undefined, "2026-12-02T00:00:00.000Z");
    expect(first).toMatchObject({ refreshed: true, neurons: 44 });
    expect(first.checklist!.entries).toHaveLength(4);
    expect((await currentChecklist({ run } as unknown as Ai, sessions, [FORMAL_SAMPLE, spokenSample], first.checklist)).refreshed).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect((await currentChecklist({ run } as unknown as Ai, sessions.slice(0, 2), [spokenSample], first.checklist)).refreshed).toBe(true);
    // A failed call keeps the checklist the writer already has.
    const failing = { run: vi.fn(async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }) } as unknown as Ai;
    expect(await currentChecklist(failing, sessions.slice(0, 2), [], first.checklist)).toEqual({ checklist: first.checklist, refreshed: false, neurons: 0 });
    expect(errors.mock.calls.map((call) => String(call[0])).join("\n")).not.toMatch(/library|council|counted heads/);
  });

  it("goes into a prompt with its quotations, and names up to five criteria to score", () => {
    const block = checklistBlock(checklist);
    expect(block).toContain("STYLE CHECKLIST");
    expect(block).toContain(`- Clause linking: ${grounded[0]!.statement}\n  Evidence: "${grounded[0]!.evidence[0]}" | "${grounded[0]!.evidence[1]}"`);
    expect(block).toContain("(seen in their speech: vocabulary only)");
    expect(checklistBlock(undefined)).toBe("");
    expect(scoringCriteria(checklist)).toEqual(["openings", "linking", "qualification", "connectives_used"]);
    expect(scoringCriteria(undefined)).toEqual([]);
  });
});

describe("draft then revise", () => {
  it("tells the revise pass to score itself on the checklist criteria and fix its weakest point", () => {
    const check = selfCheck(["openings", "linking", "words"]);
    expect(check).toContain("Score your revision from 1 to 5 on each of these: openings, linking, words.");
    expect(check).toContain("Take the criterion you scored lowest and fix the passage on that one point");
    expect(check).toContain("SCORES: openings=<1 to 5>; linking=<1 to 5>; words=<1 to 5>; weakest=<the criterion you fixed>");
    expect(selfCheck([])).toBe("");
    expect(selfCheck(undefined)).toBe("");
  });

  it("reads the score line off the end of a revision and removes it", () => {
    expect(parseSelfScore("The revised passage.\nSCORES: openings=4; linking=3; words=5; weakest=linking", ["openings", "linking", "words"])).toEqual({ text: "The revised passage.", selfScore: { scores: { openings: 4, linking: 3, words: 5 }, weakest: "linking" } });
    expect(parseSelfScore("The revised passage.\n\nscores: openings=4, linking=9, other=3, weakest=other", ["openings", "linking"])).toEqual({ text: "The revised passage.", selfScore: { scores: { openings: 4 } } });
    expect(parseSelfScore("A passage with no score line.")).toEqual({ text: "A passage with no score line." });
    expect(parseSelfScore("Text.\nSCORES: nothing readable", ["openings"])).toEqual({ text: "Text." });
  });

  it("lists what the writer changes, with counts, and says which came from corrections of a rewrite", () => {
    const block = preferencesBlock(preferences);
    expect(block).toContain('- prefers "use" where the text had "utilise" (4 revisions, 2 of them corrections of an earlier TracerText rewrite)');
    expect(block).toContain("- prefers an active verb where the text had a passive one (3 revisions)");
    expect(preferencesBlock([])).toBe("");
  });

  it("keeps the score line out of the output and records the scores, within four model calls a section", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ai, run } = recorder((draft) => `${draft}\nSCORES: openings=4; linking=3; qualification=4; connectives_used=5; weakest=linking`);
    const result = await transformWithProfile(ai, MEMO_BLANK_LINES, profile, withChecklist, { random: () => 0, condition: "checklist" });
    expect(result.transformed).not.toContain("SCORES:");
    const scored = result.sections.filter((section) => section.selfScore);
    expect(scored.length).toBeGreaterThan(0);
    expect(scored[0]!.selfScore).toEqual({ scores: { openings: 4, linking: 3, qualification: 4, connectives_used: 5 }, weakest: "linking" });
    for (const section of result.sections) expect(section.modelCalls).toBeLessThanOrEqual(5);
    expect(run.mock.calls.length).toBeLessThanOrEqual(6 * 4);
  });
});

describe("the three conditions of the controlled test", () => {
  const blocks = (prompt: string) => ({ checklist: prompt.includes("STYLE CHECKLIST"), preferences: prompt.includes("WHAT THIS WRITER CHANGES"), exemplars: prompt.includes("GENUINE WRITING BY THIS WRITER"), selfCheck: prompt.includes("SELF-CHECK BEFORE YOU ANSWER") });

  it("gives the baseline exemplars and rhythm only", async () => {
    const { ai, pass2 } = recorder();
    const result = await transformWithProfile(ai, MEMO_BLANK_LINES, profile, withChecklist, { condition: "exemplars", preferences });
    for (const prompt of pass2()) { expect(blocks(prompt)).toEqual({ checklist: false, preferences: false, exemplars: true, selfCheck: false }); expect(prompt).toContain("WRITER'S SENTENCE ARCHITECTURE"); }
    expect(result.diagnostics.condition).toMatchObject({ requested: "exemplars", applied: "exemplars", examples: "exemplars", checklistEntries: 0, preferences: 0 });
  });

  it("adds the checklist, and then the preference statements from revision pairs", async () => {
    const a = recorder(); const b = recorder();
    const checked = await transformWithProfile(a.ai, MEMO_BLANK_LINES, profile, withChecklist, { condition: "checklist", preferences });
    for (const prompt of a.pass2()) expect(blocks(prompt)).toEqual({ checklist: true, preferences: false, exemplars: true, selfCheck: true });
    expect(checked.diagnostics.condition).toMatchObject({ applied: "checklist", checklistEntries: 4, preferences: 0 });
    const traced = await transformWithProfile(b.ai, MEMO_BLANK_LINES, profile, withChecklist, { condition: "traces", preferences });
    for (const prompt of b.pass2()) expect(blocks(prompt)).toEqual({ checklist: true, preferences: true, exemplars: true, selfCheck: true });
    expect(traced.diagnostics.condition).toMatchObject({ applied: "traces", checklistEntries: 4, preferences: 2 });
  });

  it("shows the same examples in all three conditions for the same seed, so nothing else differs", async () => {
    const example = (prompt: string) => (prompt.match(/<example>[\s\S]*?<\/example>/g) ?? []).join("\n");
    const seen: string[][] = [];
    for (const condition of CONDITIONS) { const r = recorder(); await transformWithProfile(r.ai, MEMO_BLANK_LINES, profile, withChecklist, { condition, preferences, seed: 99 }); seen.push(r.pass2().map(example)); }
    expect(seen[0]!.length).toBe(6);
    expect(seen[1]).toEqual(seen[0]);
    expect(seen[2]).toEqual(seen[0]);
    const other = recorder(); await transformWithProfile(other.ai, MEMO_BLANK_LINES, profile, withChecklist, { condition: "exemplars", seed: 100 });
    expect(other.pass2().map(example)).not.toEqual(seen[0]);
  });

  it("defaults to traces when preferences exist, else the checklist, else exemplars", async () => {
    const applied = async (fingerprint: StyleFingerprint, given: StylePreference[]) => (await transformWithProfile(recorder().ai, MEMO_BLANK_LINES, profile, fingerprint, { preferences: given })).diagnostics.condition;
    expect(await applied(withChecklist, preferences)).toMatchObject({ applied: "traces", preferences: 2 });
    expect(await applied(withChecklist, [])).toMatchObject({ applied: "checklist", preferences: 0 });
    expect(await applied(base, preferences)).toMatchObject({ applied: "exemplars", checklistEntries: 0, preferences: 0 });
    expect((await applied(withChecklist, preferences)).requested).toBeUndefined();
  });

  it("records the condition, the seed and the checklist's fields in metadata, with no statement or quotation", async () => {
    const result = await transformWithProfile(recorder().ai, MEMO_BLANK_LINES, profile, withChecklist, { condition: "traces", preferences, seed: 7 });
    expect(result.diagnostics.condition).toEqual({ requested: "traces", applied: "traces", examples: "exemplars", seed: 7, checklistEntries: 4, preferences: 2 });
    expect(result.diagnostics.evidence.checklist).toEqual({ state: "present", entries: 4, fields: ["openings", "linking", "qualification", "connectives_used"], fromSpeech: 1 });
    const metadata = JSON.stringify({ ...result.diagnostics, sections: result.sections });
    for (const secret of ["utilise", "There is something in that", "counted heads", grounded[0]!.statement]) expect(metadata).not.toContain(secret);
    expect((await transformWithProfile(recorder().ai, MEMO_BLANK_LINES, profile, base)).diagnostics.evidence.checklist.state).toBe("missing");
  });
});

describe("seeded random draws", () => {
  it("gives the same order for the same seed and a different one for another", () => {
    const items = Array.from({ length: 12 }, (_, index) => index);
    expect(seededShuffle(items, 5)).toEqual(seededShuffle(items, 5));
    expect(seededShuffle(items, 5)).not.toEqual(seededShuffle(items, 6));
    expect([...seededShuffle(items, 5)].sort((a, b) => a - b)).toEqual(items);
    expect(seedOf("the same draft")).toBe(seedOf("the same draft"));
    expect(seedOf("the same draft")).not.toBe(seedOf("another draft"));
  });
});

describe("held-out check with three conditions", () => {
  const pair = (source: string, index: number): TransferPair => ({ id: `${source}:${index}`, sourceId: source, kind: "written", register: "formal", origin: "generated", sentenceFunction: "claim", neutral: `Generic statement ${source} ${index} describes the harbour in default terms for the reader.`, original: `Statement ${source} ${index}, as this writer has it, describes the harbour plainly for the reader.`, neutralWords: 12, originalWords: 13 });
  const sources = ["session-0", "session-1", "session-2", "formal-sample", "extra"];
  const pairs = sources.flatMap((source) => [0, 1, 2].map((index) => pair(source, index)));
  const revisionPairs: RevisionPair[] = sources.flatMap((source) => [{ id: `${source}:r`, sessionId: source, kind: "calibration" as const, register: "formal" as const, before: `We should utilise the ${source} plan.`, after: `We should use the ${source} plan.`, removed: "utilise", inserted: "use", at: 5 }]);
  const input = { pairs, sessions, samples: [FORMAL_SAMPLE], revisionPairs };

  it("holds back about a fifth of the sessions, whole, the same ones for the same seed", () => {
    const split = splitBySession(pairs, DEFAULT_HELD_OUT_SEED);
    expect(split).toMatchObject({ sources: 5 });
    expect(split.heldSources).toHaveLength(1);
    expect(split.held).toHaveLength(3);
    expect(split.train).toHaveLength(12);
    expect(split.held.every((item) => item.sourceId === split.heldSources[0])).toBe(true);
    expect(split.train.some((item) => item.sourceId === split.heldSources[0])).toBe(false);
    expect(splitBySession(pairs, DEFAULT_HELD_OUT_SEED).heldSources).toEqual(split.heldSources);
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => splitBySession(pairs, seed).heldSources[0])).size).toBeGreaterThan(1);
    expect(splitBySession(pairs.filter((item) => item.sourceId === "extra"), 1)).toMatchObject({ held: [], sources: 1 });
  });

  it("measures closeness in ways that depend less on topic words", () => {
    expect(charNgramOverlap("the harbour board met", "the harbour board met")).toBe(1);
    expect(charNgramOverlap("abcd efgh", "wxyz qrst")).toBe(0);
    expect(charNgramOverlap("the board is meeting today", "the board was meeting today")).toBeGreaterThan(charNgramOverlap("the board is meeting today", "a council convenes this morning"));
    // Function words carry the comparison: different topics, same connective habits.
    const habit = "so the plan is late because the survey was slow, and so the board will wait";
    expect(functionWordSimilarity(habit, "so the roof is done because the weather was dry, and so the crew will leave")).toBeGreaterThan(functionWordSimilarity(habit, "However, although plans were late, nevertheless boards must therefore wait"));
    expect(functionWordSimilarity("", "the board met")).toBe(0);
  });

  it("gives each condition its own blocks and the same examples", () => {
    const examples = ["An example of the writer's prose.", "Another example."];
    const plain = buildConditionPrompt(examples, "A generic passage.", {});
    expect(plain).toContain("<example>An example of the writer's prose.</example>");
    expect(plain).not.toContain("STYLE CHECKLIST");
    const full = buildConditionPrompt(examples, "A generic passage.", { checklist: checklistBlock(checklist), preferences: preferencesBlock(preferences) });
    expect(full).toContain("STYLE CHECKLIST");
    expect(full).toContain("WHAT THIS WRITER CHANGES");
    expect(full).toContain("<generic>\nA generic passage.\n</generic>");
  });

  it("reports, for each condition, mean closeness and how many passages moved closer, as numbers only", async () => {
    const held = splitBySession(pairs, DEFAULT_HELD_OUT_SEED).heldSources[0]!;
    const seen: string[] = [];
    // A stand-in that converts well only when it is given the preferences block, so the conditions can be told apart.
    const run = vi.fn(async (_model: string, options: unknown) => {
      const prompt = promptOf(options); seen.push(prompt);
      if (prompt.startsWith("STYLE CHECKLIST")) return { response: JSON.stringify({ entries: grounded.slice(0, 3) }), usage: { neurons: 40 } };
      if (!prompt.startsWith("CONVERT ONE PASSAGE")) return { response: JSON.stringify({ preferences: [{ statement: "prefers \"use\" where the text had \"utilise\"", count: 3, existing: null }] }), usage: { neurons: 20 } };
      const generic = tagged(prompt, "generic"); const [, source, index] = generic.match(/statement (\S+) (\d)/)!;
      return { response: prompt.includes("WHAT THIS WRITER CHANGES") ? `Statement ${source} ${index}, as this writer has it, describes the harbour plainly for the reader.` : generic, usage: { neurons: 10 } };
    });
    const report = await heldOutByCondition({ run } as unknown as Ai, input);
    expect(report).toMatchObject({ status: "completed", seed: DEFAULT_HELD_OUT_SEED, sources: 5, heldSources: 1, passages: 3, trainPairs: 12, checklistEntries: 3, preferences: 1, revisionPairs: 4, aiFailures: {} });
    expect(report.modelCalls).toBe(2 + 3 * 3);
    expect(report.neurons).toBe(40 + 20 + 9 * 10);
    expect(report.conditions.exemplars).toMatchObject({ converted: 3, closer: { wordOverlap: 0, charNgram: 0, functionWords: 0 } });
    expect(report.conditions.exemplars!.wordOverlap).toBe(report.generic.wordOverlap);
    expect(report.conditions.checklist!.closer.charNgram).toBe(0);
    expect(report.conditions.traces).toMatchObject({ converted: 3, wordOverlap: 1, charNgram: 1, closer: { wordOverlap: 3, charNgram: 3 } });
    // The protocol decides passage by passage. Identical outputs are a tie, and a tie is not a win.
    expect(report.comparisons.tracesOverChecklist).toMatchObject({ passages: 3, wins: { wordOverlap: 3, charNgram: 3 } });
    expect(report.comparisons.checklistOverExemplars).toEqual({ passages: 3, wins: { wordOverlap: 0, charNgram: 0, functionWords: 0 } });
    // Nothing from the held-out session reaches any prompt except its own generic rendering.
    for (const prompt of seen) { expect(prompt).not.toContain(`Statement ${held} `); expect(prompt).not.toContain(`utilise the ${held} plan`); }
    expect(JSON.stringify(report)).not.toMatch(/harbour|utilise|library/);
  });

  it("is repeatable with the same seed, and says so when there is too little to hold out", async () => {
    const echo = () => ({ run: vi.fn(async (_model: string, options: unknown) => { const prompt = promptOf(options); return { response: prompt.startsWith("CONVERT ONE PASSAGE") ? tagged(prompt, "generic") : "{}" }; }) }) as unknown as Ai;
    const first = await heldOutByCondition(echo(), input, 31); const second = await heldOutByCondition(echo(), input, 31);
    expect(second).toEqual(first);
    expect(first.seed).toBe(31);
    const idle = vi.fn(async () => ({ response: "x" }));
    expect(await heldOutByCondition({ run: idle } as unknown as Ai, { ...input, pairs: pairs.filter((item) => item.sourceId === "extra") })).toMatchObject({ status: "too_few_sources", modelCalls: 0 });
    expect(idle).not.toHaveBeenCalled();
  });
});
