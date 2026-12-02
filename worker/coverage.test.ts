import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { sentenceCoverage } from "./styleCoverage";
import { assessSafety } from "./styleGuards";
import { repairBySentenceReversion, repairSentences, revertSentences } from "./styleRepair";
import { transformWithProfile } from "./styleTransformer";

/**
 * Two production runs on 2 December 2026 lost content after the faithfulness
 * check: one section came back without one of its sentences, and another had
 * the first sentence of a paragraph either missing or attached to the end of
 * the paragraph before. The text here is invented. The shapes are those two.
 */

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" });

// One paragraph of four sentences.
const s1 = "The harbour board opened the new slipway in April, after two winters of delay.";
const s2 = "Fishing crews had asked for it since the old ramp cracked in the storm of 2019.";
const s3 = "The board paid for the concrete from the mooring fees it collects each summer.";
const s4 = "Larger boats can now be hauled out for repair without waiting for a spring tide.";
const one = [s1, s2, s3, s4].join(" ");
const c1 = "In April, after two winters of delay, the harbour board opened the new slipway.";
const c2 = "Since the old ramp cracked in the storm of 2019, fishing crews had asked for it.";
const c4 = "Without waiting for a spring tide, larger boats can now be hauled out for repair.";
/** The rewrite dropped the third sentence. It reads smoothly and keeps every figure and name. */
const droppedOne = [c1, c2, c4].join(" ");

// Two paragraphs. The rewrite dropped the sentence that opens the second.
const t1 = "The lifeboat station sits on the north quay, beside the fuel store.";
const t2 = "Its crew of volunteers answered forty calls during the last season.";
const u1 = "The harbour master keeps the tide tables and posts them at the gate every Monday.";
const u2 = "Visiting yachts are asked to report to the office before they take a berth.";
const two = `${t1} ${t2}\n\n${u1} ${u2}`;
const t2r = "During the last season its crew of volunteers answered forty calls.";
const u2r = "Before they take a berth, visiting yachts are asked to report to the office.";
const droppedOpener = `${t1} ${t2r}\n\n${u2r}`;

const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
function fakeAi(structural: string, faithfulness: (prompt: string) => string) {
  const run = vi.fn(async (_model: string, options: unknown) => {
    const prompt = promptOf(options);
    return { response: prompt.startsWith("PASS 1") ? structural : prompt.startsWith("PASS 2") ? tagged(prompt, "current_draft") : prompt.startsWith("FAITHFULNESS CHECK") ? faithfulness(prompt) : '{"closer":"A","confidence":0.8}' };
  });
  return { ai: { run } as unknown as Ai, run };
}
const candidateFirst = { random: () => 0 };

afterEach(() => { vi.restoreAllMocks(); });

describe("sentence coverage", () => {
  it("passes a rewrite that rebuilds, splits or merges sentences and keeps them all", () => {
    expect(sentenceCoverage(one, one)).toMatchObject({ ok: true, missing: 0, outOfOrder: 0, shortBy: 0 });
    expect(sentenceCoverage(one, [c1, c2, s3, c4].join(" ")).ok).toBe(true);
    const split = one.replace(", after two winters of delay.", ". That came after two winters of delay.");
    expect(sentenceCoverage(one, split).ok).toBe(true);
    const merged = one.replace("of 2019. The board paid", "of 2019, and the board paid");
    expect(sentenceCoverage(one, merged).ok).toBe(true);
    expect(sentenceCoverage(two, `${t1} ${t2r}\n\n${u1} ${u2r}`).ok).toBe(true);
  });

  it("fails a rewrite that leaves a source sentence out", () => {
    expect(sentenceCoverage(one, droppedOne)).toMatchObject({ ok: false, missing: 1, misplaced: 0 });
    expect(sentenceCoverage(two, droppedOpener)).toMatchObject({ ok: false, missing: 1 });
  });

  it("fails a rewrite that moves a sentence into another paragraph", () => {
    const moved = `${t1} ${t2} ${u1}\n\n${u2}`;
    expect(sentenceCoverage(two, moved)).toMatchObject({ ok: false, missing: 1, misplaced: 1, paragraphsDiffer: false });
  });

  it("fails a rewrite that changes the order of sentences inside a paragraph", () => {
    expect(sentenceCoverage(one, [s1, s3, s2, s4].join(" "))).toMatchObject({ ok: false, missing: 0, outOfOrder: 1 });
  });

  it("fails output more than 5% shorter than its source, and a changed number of paragraphs", () => {
    const trimmed = one.replace(", after two winters of delay", "").replace(" each summer", "");
    expect(one.split(" ")).toHaveLength(59);
    expect(sentenceCoverage(one, trimmed)).toMatchObject({ ok: false, missing: 0, shortBy: 4 });
    expect(sentenceCoverage(one, one.replace(" each summer", "")).ok).toBe(true);
    expect(sentenceCoverage(two, two.replace("\n\n", " "))).toMatchObject({ ok: false, paragraphsDiffer: true });
  });

  it("is a gate: a rewrite that drops a sentence is refused even when it keeps every fact and name", () => {
    const report = assessSafety(one, droppedOne);
    expect(report.valid).toBe(false);
    expect(report.gates).toContain("SENTENCE_COVERAGE");
    expect(report.protectedFactFailures + report.protectedTermFailures + report.semanticHardFailures).toBe(0);
  });
});

describe("reverting sentences never loses or moves one", () => {
  it("puts back a sentence the rewrite dropped, even when a different sentence is the one reverted", () => {
    // Shape of the first loss: the judge flags sentence 1, and sentence 3 is the one that is missing.
    const result = revertSentences(one, droppedOne, [0]);
    expect(result.text).toBe([s1, s2, s3, c4].join(" "));
    expect(sentenceCoverage(one, result.text).ok).toBe(true);
    // With nothing flagged at all, the dropped sentence still comes back.
    expect(revertSentences(one, droppedOne, []).text).toBe([c1, s2, s3, c4].join(" "));
  });

  it("puts a dropped paragraph opener back at the head of its own paragraph, not at the end of the one before", () => {
    // Shape of the second loss: the judge reports the opener of paragraph two as dropped, by its source number.
    const result = revertSentences(two, droppedOpener, [], [2]);
    expect(result.text).toBe(`${t1} ${t2r}\n\n${u1} ${u2}`);
    expect(result.text.split("\n\n")[0]).not.toContain("tide tables");
    expect(repairSentences(result.text.split("\n\n")[1]!)[0]).toBe(u1);
    expect(sentenceCoverage(two, result.text).ok).toBe(true);
  });

  it("returns the whole source when the rewrite did not keep the paragraphs", () => {
    expect(revertSentences(two, droppedOpener.replace("\n\n", " "), [0])).toEqual({ text: two, revertedSentences: 4 });
    expect(repairBySentenceReversion(two, droppedOpener.replace("\n\n", " "))).toBeUndefined();
  });

  it("repairs a rewrite that dropped a sentence by restoring it and keeping the rest", () => {
    const repaired = repairBySentenceReversion(one, droppedOne)!;
    expect(repaired.text).toContain(s3);
    expect(repaired.text).toContain(c1);
    expect(repaired.text).toContain(c4);
    expect(assessSafety(one, repaired.text).valid).toBe(true);
  });
});

describe("the pipeline returns every source sentence", () => {
  it("restores a dropped sentence when the judge flags a different one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ai } = fakeAi(droppedOne, () => '{"flags":[{"output":1,"kind":"strength"}]}');
    const result = await transformWithProfile(ai, one, profile, fingerprint, candidateFirst);
    for (const sentence of [s1, s3]) expect(result.transformed).toContain(sentence);
    expect(sentenceCoverage(one, result.transformed).ok).toBe(true);
    expect(result.sections[0]!.coverage).toMatchObject({ status: "passed", missing: 0, misplaced: 0, outOfOrder: 0, shortBy: 0 });
    expect(result.sections[0]!.refusedGates).toContain("SENTENCE_COVERAGE");
  });

  it("keeps a paragraph opener in its paragraph when the judge reports it dropped", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ai } = fakeAi(droppedOpener, () => '{"flags":[{"output":null,"source":3,"kind":"dropped"}]}');
    const result = await transformWithProfile(ai, two, profile, fingerprint, candidateFirst);
    const [first, second] = result.transformed.split("\n\n");
    expect(first).not.toContain("tide tables");
    expect(second!.startsWith(u1)).toBe(true);
    expect(sentenceCoverage(two, result.transformed).ok).toBe(true);
  });

  it("records the coverage result for every prose section, and not_rewritten for a section returned as its source", async () => {
    const { ai } = fakeAi(one, () => '{"flags":[]}');
    const result = await transformWithProfile(ai, one, profile, fingerprint, candidateFirst);
    expect(result.transformed).toBe(one);
    expect(result.sections[0]!.coverage).toEqual({ status: "not_rewritten", missing: 0, misplaced: 0, outOfOrder: 0, paragraphsDiffer: false, shortBy: 0 });
  });
});
