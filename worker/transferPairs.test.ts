import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, TransferPair, WriterProfile, WritingSample, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { MEMO_BLANK_LINES, recastMemo } from "./fixtures/memoBenchmark";
import { FORMAL_PROSE, FORMAL_SAMPLE, PASTED_REPORT } from "./fixtures/writerSamples";
import { buildConversionPrompt, heldOutEvaluation, splitHeldOut, tokenOverlap } from "./heldOut";
import { assessSafety, commaSplices, markerChanges } from "./styleGuards";
import { buildVoicePrompt, usableObservations } from "./stylePrompts";
import { transformWithProfile } from "./styleTransformer";
import { buildNeutralPrompt, buildTransferPairs, corpusKey, functionOfPassage, functionOfSentence, naturalPairs, pairCounts, pairPassages, prosePassages, rejectPair, selectPairs, showablePairs, speechVocabulary, transferPairBlock } from "./transferPairs";

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const transcript = "so um the main thing I want to say is the branch is not failing, right, it is doing a different job. because when you go in there in the afternoon it is full so the loan numbers are low but the place is busy. so we counted. we went in three times and we counted heads because nobody had asked. so what I would do is start with what the branch is for and then ask the people who use it. ".repeat(6);
const spokenSample: WritingSample = { id: "talk", register: "informal", kind: "spoken", text: transcript, createdAt: "2026-02-02" };
const pastedSample: WritingSample = { id: "report", register: "formal", kind: "written", text: `${PASTED_REPORT}\n${FORMAL_PROSE}`, createdAt: "2026-02-03" };
/** A stand-in corpus: four calibration texts, a messy pasted report, and a transcript. */
const corpus = { sessions, samples: [pastedSample, spokenSample] };
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE, spokenSample]);

const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
/** A flat rendering by rule: the stand-in for the model that writes the generic side. It swaps a few words and never touches a figure or a name. */
const flatten = (passage: string) => passage.replace(/\bbut\b/g, "however").replace(/\bso\b/g, "therefore").replace(/\bbecause\b/g, "due to the fact that").replace(/\bis\b/g, "can be considered").replace(/\bask\b/g, "enquire of").replace(/\bneeds?\b/g, "requires").replace(/\bwhich\b/g, "and this").replace(/\bwhen\b/g, "at the time that").replace(/\bthe\b/g, "this");
const numbered = (prompt: string) => tagged(prompt, "passages").split("\n").map((line) => line.replace(/^\d+:\s*/, ""));
/** The neutraliser, with a few faults on purpose so the filter has something to reject. */
function neutraliser(fault: (passage: string, index: number) => string | undefined = flatten) {
  let seen = 0;
  const run = vi.fn(async (_model: string, options: unknown) => ({ response: numbered(promptOf(options)).map((passage, index) => { const neutral = fault(passage, seen); seen += 1; return neutral === undefined ? "" : `${index + 1}: ${neutral}`; }).filter(Boolean).join("\n"), usage: { neurons: 20 } }));
  return { ai: { run } as unknown as Ai, run };
}
const pair = (id: string, overrides: Partial<TransferPair> = {}): TransferPair => ({ id, sourceId: id.split(":")[0]!, kind: "written", register: "formal", origin: "generated", sentenceFunction: "claim", neutral: `The generic version of passage ${id} states the matter in default terms.`, original: `Passage ${id}, put the way this writer puts things, states the matter.`, neutralWords: 12, originalWords: 12, ...overrides });

afterEach(() => { vi.restoreAllMocks(); });

describe("passages for pairs", () => {
  it("takes whole passages of one to three sentences, as running prose", () => {
    const passages = prosePassages(PASTED_REPORT);
    expect(passages.length).toBeGreaterThanOrEqual(3);
    for (const passage of passages) {
      expect(passage.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(3);
      expect(passage).toMatch(/[.!?]$/);
      for (const gone of ["Key points", "Figure 2", "Harlow", "1,204", "Loans per head"]) expect(passage).not.toContain(gone);
    }
  });

  it("covers calibration finals, written samples and windows of cleaned speech, and leaves the revision task out", () => {
    const passages = pairPassages(corpus.sessions, corpus.samples);
    expect(new Set(passages.map((passage) => passage.kind))).toEqual(new Set(["written", "spoken"]));
    expect(passages.some((passage) => passage.sourceId === "report" && passage.register === "formal")).toBe(true);
    expect(passages.filter((passage) => passage.kind === "spoken").every((passage) => passage.register === "informal" && !/[.,?]/.test(passage.text) && !/\bum\b/.test(passage.text))).toBe(true);
    const revision = sessions.findIndex((item) => item.taskType === "revision");
    expect(passages.some((passage) => passage.sourceId === `session-${revision}`)).toBe(false);
  });

  it("gives the corpus a key that changes only when the passages change", () => {
    const passages = pairPassages(corpus.sessions, corpus.samples);
    expect(corpusKey(passages)).toBe(corpusKey(pairPassages(corpus.sessions, corpus.samples)));
    expect(corpusKey(passages)).not.toBe(corpusKey(pairPassages(corpus.sessions, [pastedSample])));
    expect(corpusKey(passages)).toMatch(/^v1-\d+-[0-9a-f]+$/);
  });
});

describe("the generic side", () => {
  it("asks for the same content in flat default phrasing, numbered, and nothing else", () => {
    const prompt = buildNeutralPrompt(["First passage here.", "Second passage here."]);
    expect(prompt.startsWith("NEUTRAL RENDERING")).toBe(true);
    for (const rule of ["Every fact, name, number and date stays exactly as written.", "Same register.", "Generic expression.", "within about a fifth of the passage's word count", "Do not copy the passage."]) expect(prompt).toContain(rule);
    expect(prompt).toContain("<passages>\n1: First passage here.\n2: Second passage here.\n</passages>");
    expect(buildNeutralPrompt(["so we counted heads three times"], true)).toContain("transcribed from speech");
  });

  it("rejects a pair that would teach nothing or teach the wrong thing", () => {
    const original = "The board met in March 2026 and approved a budget of 40% more than Harbour Trust had asked for.";
    expect(rejectPair("In March 2026 the board held a meeting and agreed a budget 40% higher than the amount Harbour Trust requested.", original)).toBeUndefined();
    expect(rejectPair(undefined, original)).toBe("empty");
    expect(rejectPair("Too short.", original)).toBe("empty");
    expect(rejectPair(original.replace("approved", "agreed"), original)).toBe("identical");
    expect(rejectPair("In March 2026 the board held a meeting and agreed a budget 45% higher than the amount Harbour Trust requested.", original)).toBe("facts");
    expect(rejectPair("In March 2026 the board held a meeting and agreed a budget 40% higher than the amount the trust requested.", original)).toBe("names");
    expect(rejectPair("In March 2026 the board gave Harbour Trust 40% more.", original)).toBe("length");
    expect(rejectPair(`${"In March 2026 the board held a long and careful meeting, with every member present, and after a full discussion ".repeat(2)}agreed a budget 40% higher than Harbour Trust requested.`, original)).toBe("length");
  });

  it("builds pairs for a stand-in corpus in batches, and counts what the filter rejects", async () => {
    const passages = pairPassages(corpus.sessions, corpus.samples);
    // Every seventh reply is a copy, every ninth loses a line, every eleventh is cut in half.
    const { ai, run } = neutraliser((passage, index) => index % 7 === 3 ? passage : index % 9 === 5 ? undefined : index % 11 === 8 ? passage.split(" ").slice(0, Math.floor(passage.split(" ").length / 2)).join(" ") : flatten(passage));
    const report = await buildTransferPairs(ai, passages, corpus.samples);
    expect(report.passages).toBe(passages.length);
    expect(run).toHaveBeenCalledTimes(report.modelCalls);
    expect(report.modelCalls).toBe(Math.ceil(passages.filter((item) => item.kind !== "spoken").length / 6) + Math.ceil(passages.filter((item) => item.kind === "spoken").length / 6));
    const rejected = Object.values(report.rejected).reduce((sum, value) => sum + value, 0);
    expect(report.kept + rejected).toBe(passages.length);
    expect(report.rejected.identical).toBeGreaterThan(0);
    expect(report.rejected.empty).toBeGreaterThan(0);
    expect(report.rejected.length).toBeGreaterThan(0);
    expect(report.kept).toBeGreaterThan(passages.length / 2);
    expect(report.neurons).toBe(20 * report.modelCalls);
    for (const item of report.pairs) { expect(item.neutral).not.toBe(item.original); expect(item.originalWords).toBeGreaterThan(0); }
    const counts = pairCounts(report.pairs);
    expect(counts.total).toBe(report.kept);
    expect(counts.formal).toBeGreaterThan(0);
    expect(counts.spoken).toBeGreaterThan(0);
    // The stand-in corpus numbers that go in the research log.
    console.info(JSON.stringify({ standInCorpus: { passages: report.passages, kept: report.kept, rejected: report.rejected, counts, modelCalls: report.modelCalls } }));
  });

  it("loses only the batch whose call fails, stops on an exhausted allowance, and logs no passage", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const passages = pairPassages(corpus.sessions, corpus.samples);
    let calls = 0;
    const flaky = { run: vi.fn(async (_model: string, options: unknown) => { calls += 1; if (calls === 2) throw new Error("3040: Capacity temporarily exceeded"); return { response: numbered(promptOf(options)).map((passage, index) => `${index + 1}: ${flatten(passage)}`).join("\n") }; }) } as unknown as Ai;
    const partial = await buildTransferPairs(flaky, passages, corpus.samples);
    expect(partial.aiFailures).toEqual({ AI_REQUEST_FAILED: 1 });
    expect(partial.kept).toBeGreaterThan(0);
    const none = await buildTransferPairs({ run: vi.fn(async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }) } as unknown as Ai, passages, corpus.samples);
    expect(none.kept).toBe(0);
    expect(none.aiFailures.AI_QUOTA_EXHAUSTED).toBeGreaterThanOrEqual(1);
    expect(errors.mock.calls.map((call) => String(call[0])).join("\n")).not.toMatch(/library|branch|counted heads/);
  });

  it("makes natural pairs from speech the writer then edited, with no model call", () => {
    const edited: WritingSample = { id: "edit", register: "formal", kind: "edited", text: "The branch is not failing. It is doing a different job, and in the afternoon it is full although the loan numbers are low. We counted heads on three visits, because nobody had asked the people who use it what they came for.", createdAt: "2026-02-04" };
    const pairs = naturalPairs([spokenSample, edited]);
    expect(pairs.length).toBeGreaterThan(0);
    for (const item of pairs) { expect(item).toMatchObject({ origin: "natural", kind: "edited", register: "formal", sourceId: "edit" }); expect(item.neutral).not.toMatch(/[.,]/); expect(item.original).toMatch(/[.]$/); }
    expect(naturalPairs([edited])).toEqual([]);
    expect(naturalPairs([spokenSample])).toEqual([]);
  });
});

describe("choosing pairs for a section", () => {
  it("classifies what a sentence is doing", () => {
    expect(functionOfSentence("Weeks 1-2: Screen the short list of districts.")).toBe("list_item");
    expect(functionOfSentence("The council should repeat the review before any closure.")).toBe("recommendation");
    expect(functionOfSentence("Agree the terms before work begins.")).toBe("recommendation");
    expect(functionOfSentence("A branch goes forward only if it has a named lead.")).toBe("condition");
    expect(functionOfSentence("A 2026 review found that 31% of water was lost.")).toBe("evidence");
    expect(functionOfSentence("A town library is judged too often by the wrong measure.")).toBe("claim");
    expect(functionOfPassage("A library is judged by the wrong measure. The council should repeat the review. It should ask the readers.")).toBe("recommendation");
  });

  const pool = [
    ...["a", "b", "c"].flatMap((source) => [pair(`${source}:1`, { sentenceFunction: "claim" }), pair(`${source}:2`, { sentenceFunction: "recommendation" }), pair(`${source}:3`, { sentenceFunction: "evidence" })]),
    pair("note:1", { register: "informal" }), pair("note:2", { register: "informal", sentenceFunction: "recommendation" }),
    pair("talk:1", { kind: "spoken", register: "informal" }), pair("talk:2", { kind: "spoken", register: "informal" }),
  ];

  it("draws pairs in the draft's register at random by seed, as many as fit the word budget", () => {
    const chosen = selectPairs(pool, "formal", 5);
    expect(chosen).toHaveLength(9);
    expect(chosen.every((item) => item.register === "formal" && item.kind !== "spoken")).toBe(true);
    expect(selectPairs(pool, "formal", 5)).toEqual(chosen);
    expect(new Set([1, 2, 3, 4, 5, 6].map((seed) => selectPairs(pool, "formal", seed).map((item) => item.id).join(","))).size).toBeGreaterThan(1);
    // A tighter budget sends fewer, and never fewer than four.
    expect(selectPairs(pool, "formal", 5, 60)).toHaveLength(4);
    // The draw does not look at what any passage is about or what its sentences do.
    const functions = new Set(chosen.map((item) => item.sentenceFunction));
    expect(functions.size).toBeGreaterThan(1);
  });

  it("never shows a spoken pair to a formal or neutral draft, and may show one to a conversational draft", () => {
    for (const register of ["formal", "neutral"] as const) { expect(showablePairs(pool, register).some((item) => item.kind === "spoken")).toBe(false); expect(selectPairs(pool, register, 3).some((item) => item.kind === "spoken")).toBe(false); }
    expect(showablePairs(pool, "conversational").filter((item) => item.kind === "spoken")).toHaveLength(2);
    expect(selectPairs(pool, "conversational", 3).every((item) => item.register === "informal")).toBe(true);
  });

  it("puts natural pairs first, fills from the other written register only when its own is short, and shows none when there are too few", () => {
    const natural = pair("edit:natural:0", { origin: "natural", kind: "edited" });
    expect(selectPairs([...pool, natural], "formal", 9)[0]).toBe(natural);
    const thin = [pair("a:1"), pair("a:2"), pair("note:1", { register: "informal" }), pair("note:2", { register: "informal" })];
    expect(selectPairs(thin, "formal", 1)).toHaveLength(4);
    expect(selectPairs(thin.slice(0, 3), "formal", 1)).toEqual([]);
    expect(selectPairs(Array.from({ length: 4 }, (_, index) => pair(`talk:${index}`, { kind: "spoken", register: "informal" })), "formal", 1)).toEqual([]);
  });

  it("turns speech into one line of connectives for a formal draft, never into an example", () => {
    const spoken = Array.from({ length: 4 }, (_, index) => pair(`talk:${index}`, { kind: "spoken", register: "informal", original: "so we counted heads because nobody had asked so we went back and then we counted again", neutral: "Therefore we counted the people present, since no one had enquired, and we returned to count again." }));
    const line = speechVocabulary(spoken);
    expect(line).toContain('"so" (8 times)');
    expect(line).toContain('"because" (4 times)');
    expect(line).toContain("This is vocabulary only.");
    expect(line).not.toContain("counted heads");
    expect(speechVocabulary(pool.filter((item) => item.kind !== "spoken"))).toBe("");
  });
});

describe("the voice pass is shown the task done", () => {
  const formalPairs = Array.from({ length: 8 }, (_, index) => pair(`src${index % 4}:${index}`, { sentenceFunction: index % 2 ? "recommendation" : "claim" }));
  const draft = "The policy assessment therefore recommends a wider review of the evidence before any closure. The framework for that review was agreed with the librarians, and the findings were shared with every branch.";

  it("presents each pair as a generic version then this writer's version, and the section as the next generic version", () => {
    const block = transferPairBlock(formalPairs.slice(0, 4));
    expect(block).toContain("TRANSFER PAIRS (the task, done by this writer)");
    expect(block).toContain(`Pair 1\n<generic>${formalPairs[0]!.neutral}</generic>\n<this_writer>${formalPairs[0]!.original}</this_writer>`);
    expect(block.indexOf("<generic>")).toBeLessThan(block.indexOf("<this_writer>"));
    expect(block).toContain("The passage you are given is the next generic version.");
    expect(block).toContain("Where the passage already reads like the right-hand side, leave it.");
  });

  it("shows exemplars by default, so the conditions of the controlled test differ in nothing else", async () => {
    const prompts: string[] = [];
    const run = vi.fn(async (_model: string, options: unknown) => { const prompt = promptOf(options); prompts.push(prompt); return { response: prompt.startsWith("PASS 1") ? tagged(prompt, "passage") : tagged(prompt, "current_draft") }; });
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, { pairs: formalPairs });
    expect(prompts.filter((prompt) => prompt.startsWith("PASS 2")).every((prompt) => prompt.includes("GENUINE WRITING BY THIS WRITER") && !prompt.includes("TRANSFER PAIRS"))).toBe(true);
    expect(result.diagnostics.condition.examples).toBe("exemplars");
    expect(result.diagnostics.evidence.pairs.sent.pairs).toBe(0);
  });

  it("replaces the exemplar block in the voice prompt with the pair block, and keeps the gates' rules", () => {
    const block = transferPairBlock(formalPairs.slice(0, 5));
    const withPairs = buildVoicePrompt(draft, draft, [], profile, fingerprint, { register: "formal", pairBlock: block });
    expect(withPairs).toContain(block);
    expect(withPairs).not.toContain("GENUINE WRITING BY THIS WRITER");
    expect(withPairs).not.toContain("<example>");
    for (const kept of ["FORM (these hold for every sentence)", "CONTENT LEDGER", "FIXED CONTENT", "Incidental, never transfer it"]) expect(withPairs).toContain(kept);
    const without = buildVoicePrompt(draft, draft, [], profile, fingerprint, { register: "formal" });
    expect(without).toContain("GENUINE WRITING BY THIS WRITER");
    expect(without).not.toContain("TRANSFER PAIRS");
  });

  it("sends pairs in the voice pass of a run, reports them in metadata, and leaves every gate and judge in place", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const prompts: string[] = [];
    const run = vi.fn(async (_model: string, options: unknown) => { const prompt = promptOf(options); prompts.push(prompt); return { response: prompt.startsWith("PASS 1") ? recastMemo(tagged(prompt, "passage")) : prompt.startsWith("PASS 2") ? tagged(prompt, "current_draft") : prompt.startsWith("FAITHFULNESS CHECK") ? '{"flags":[]}' : '{"closer":"A","confidence":0.8}' }; });
    const spoken = Array.from({ length: 5 }, (_, index) => pair(`talk:${index}`, { kind: "spoken", register: "informal", original: "so we counted heads because nobody had asked so we went back", neutral: "Therefore we counted the people present, since no one had enquired, and returned." }));
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, { random: () => 0, pairs: [...formalPairs, ...spoken], examples: "pairs", seed: 11 });
    const voice = prompts.filter((prompt) => prompt.startsWith("PASS 2")); const structural = prompts.filter((prompt) => prompt.startsWith("PASS 1"));
    expect(voice).toHaveLength(6);
    for (const prompt of voice) { expect(prompt).toContain("TRANSFER PAIRS"); expect(prompt.match(/<this_writer>/g)).toHaveLength(8); expect(prompt).not.toContain("counted heads"); expect(prompt).toContain("IN SPEECH this person links points with"); }
    for (const prompt of structural) expect(prompt).not.toContain("TRANSFER PAIRS");
    expect(result.diagnostics.evidence.pairs).toEqual({ available: { total: 13, formal: 8, informal: 0, spoken: 5, natural: 0 }, sent: { pairs: 8, formal: 8, informal: 0, sectionsWithPairs: 6 } });
    expect(prompts.filter((prompt) => prompt.startsWith("FAITHFULNESS CHECK")).length).toBeGreaterThan(0);
    expect(result.sections.filter((section) => section.outcome !== "preserved").every((section) => section.coverage !== undefined)).toBe(true);
    expect(JSON.stringify(result.diagnostics.evidence)).not.toContain("generic version");
  });

  it("falls back to exemplars when the writer has too few pairs", async () => {
    const prompts: string[] = [];
    const run = vi.fn(async (_model: string, options: unknown) => { const prompt = promptOf(options); prompts.push(prompt); return { response: prompt.startsWith("PASS 1") ? tagged(prompt, "passage") : tagged(prompt, "current_draft") }; });
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, { pairs: formalPairs.slice(0, 2), examples: "pairs" });
    expect(prompts.filter((prompt) => prompt.startsWith("PASS 2")).every((prompt) => prompt.includes("GENUINE WRITING BY THIS WRITER") && !prompt.includes("TRANSFER PAIRS"))).toBe(true);
    expect(result.diagnostics.evidence.pairs.sent).toEqual({ pairs: 0, formal: 0, informal: 0, sectionsWithPairs: 0 });
  });
});

describe("thinking observations have to earn their place", () => {
  it("keeps only observations with a contrast and three instances, one per aspect", () => {
    expect(usableObservations([
      { aspect: "connectives", observation: "Uses because to introduce reasons.", count: 9 },
      { aspect: "opening", observation: "Opens with the conclusion where a default writer builds up to it.", count: 2 },
      { aspect: "commitment", observation: "Hedges a claim where a default writer states it flatly.", count: 3 },
      { aspect: "commitment", observation: "States a claim flatly where a default writer would hedge it.", count: 8 },
      { aspect: "words", observation: "Says \"use\" instead of \"utilise\".", count: 4 },
    ])).toEqual([{ aspect: "commitment", observation: "States a claim flatly where a default writer would hedge it.", count: 8 }, { aspect: "words", observation: "Says \"use\" instead of \"utilise\".", count: 4 }]);
  });
});

describe("gates from the model experiment", () => {
  it("refuses a comma splice made by joining two source sentences", () => {
    const source = "The council does not need to map another district. The first survey covered every branch in the valley.";
    const spliced = "The council does not need to map another district, the first survey covered every branch in the valley.";
    expect(commaSplices(source, spliced)).toBe(1);
    expect(markerChanges(source, spliced).join(" ")).toContain("1 comma splice was created");
    expect(assessSafety(source, spliced).gates).toContain("COMMA_SPLICE");
    expect(commaSplices(source, source)).toBe(0);
    expect(commaSplices(source, source.replace("district. The first", "district, and the first"))).toBe(0);
    expect(commaSplices(source, source.replace("district. The first", "district, because the first"))).toBe(0);
  });

  it("refuses a causal as or since that the source does not have", () => {
    const source = "The harbour plan is already in force. The board lists dredging and lighting among its duties.";
    const causal = "The harbour plan is already in force, as the board lists dredging and lighting among its duties.";
    expect(markerChanges(source, causal).join(" ")).toContain('A causal "as" or "since" was introduced');
    expect(assessSafety(source, causal).gates).toContain("CAUSAL_AS");
    expect(assessSafety(source, source.replace("force. The", "force, since the")).gates).toEqual(expect.arrayContaining(["CAUSAL_AS"]));
    // "As" that gives no reason is left alone, and so is one the source already had.
    expect(markerChanges(source, source).join(" ")).not.toContain("causal");
    expect(markerChanges("The board met, as the minutes show.", "As the minutes show, the board met.").join(" ")).not.toContain("was introduced");
    expect(markerChanges("Costs such as fuel are rising.", "Costs, such as fuel, are rising.").join(" ")).not.toContain("causal");
  });

  it("refuses a connective placed in the middle of a sentence where the source had none", () => {
    const source = "The contractor has a costed plan by week 16, and the lead confirms that the crews can use it.";
    const joined = "The contractor has a costed plan by week 16, moreover, the lead confirms that the crews can use it.";
    expect(markerChanges(source, joined).join(" ")).toContain("A connective was placed in the middle of a sentence");
    expect(assessSafety(source, joined).gates).toContain("MID_CONNECTIVE");
    expect(markerChanges(source, source).join(" ")).not.toContain("middle of a sentence");
    expect(markerChanges("The plan is sound; however, it is late.", "The plan is sound; however, it is still late.").join(" ")).not.toContain("middle of a sentence");
  });
});

describe("the held-out check", () => {
  const many = Array.from({ length: 20 }, (_, index) => pair(`src${index % 5}:${String(index).padStart(2, "0")}`, { neutral: `Generic statement number ${index} describes the harbour in default terms for the reader.`, original: `Statement ${index}, as this writer has it, describes the harbour plainly for the reader.` }));

  it("holds back about a fifth of the written pairs, the same ones every time, and no speech", () => {
    const { train, held } = splitHeldOut([...many, pair("talk:1", { kind: "spoken", register: "informal" })]);
    expect(held).toHaveLength(4);
    expect(train).toHaveLength(16);
    expect(held.map((item) => item.id)).toEqual(splitHeldOut([...many].reverse()).held.map((item) => item.id));
    expect([...train, ...held].some((item) => item.kind === "spoken")).toBe(false);
    expect(train.some((item) => held.includes(item))).toBe(false);
  });

  it("measures shared wording from 0 to 1", () => {
    expect(tokenOverlap("the harbour board met", "the harbour board met")).toBe(1);
    expect(tokenOverlap("alpha beta", "gamma delta")).toBe(0);
    expect(tokenOverlap("the board met in March", "in March the board met")).toBe(1);
    expect(tokenOverlap("the board met", "the board met again in March")).toBeCloseTo(2 * 1 * .5 / 1.5, 3);
  });

  it("shows only the other pairs when converting a held-out passage", () => {
    const { train, held } = splitHeldOut(many);
    const prompt = buildConversionPrompt(train.slice(0, 5), held[0]!.neutral);
    expect(prompt).toContain(`<generic>\n${held[0]!.neutral}\n</generic>`);
    expect(prompt).not.toContain(held[0]!.original);
  });

  it("reports how much closer the converted text is to the writer's own passage, as numbers only", async () => {
    // The stand-in converter does what a good one would: it writes the passage the way the writer has it.
    const converter = vi.fn(async (_model: string, options: unknown) => { const generic = tagged(promptOf(options), "generic"); const index = generic.match(/number (\d+)/)![1]; return { response: `Statement ${index}, as this writer has it, describes the harbour plainly for the reader.`, usage: { neurons: 9 } }; });
    const good = await heldOutEvaluation({ run: converter } as unknown as Ai, many, fingerprint);
    expect(good).toMatchObject({ status: "completed", pairs: 20, heldOut: 4, converted: 4, improved: 4, overlapConverted: 1, modelCalls: 4, neurons: 36, aiFailures: {} });
    expect(good.overlapGeneric).toBeLessThan(.7);
    expect(good.overlapGain).toBeGreaterThan(.3);
    expect(typeof good.rhythmGeneric).toBe("number");
    expect(typeof good.rhythmConverted).toBe("number");
    expect(Object.values(good).every((value) => typeof value !== "string" || ["completed"].includes(value))).toBe(true);
    for (const [, options] of converter.mock.calls) for (const item of splitHeldOut(many).held) expect(promptOf(options)).not.toContain(item.original);
    // A converter that changes nothing gains nothing.
    const echo = await heldOutEvaluation({ run: vi.fn(async (_model: string, options: unknown) => ({ response: tagged(promptOf(options), "generic") })) } as unknown as Ai, many);
    expect(echo).toMatchObject({ status: "completed", improved: 0, overlapGain: 0 });
    expect(echo.rhythmGeneric).toBeUndefined();
  });

  it("says so when there are too few pairs or the model does not answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const idle = vi.fn(async () => ({ response: "x" }));
    expect(await heldOutEvaluation({ run: idle } as unknown as Ai, many.slice(0, 6))).toMatchObject({ status: "too_few_pairs", converted: 0, modelCalls: 0 });
    expect(idle).not.toHaveBeenCalled();
    const failed = await heldOutEvaluation({ run: vi.fn(async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }) } as unknown as Ai, many);
    expect(failed.status).toBe("no_conversions");
    expect(failed.aiFailures.AI_QUOTA_EXHAUSTED).toBeGreaterThanOrEqual(1);
  });
});
