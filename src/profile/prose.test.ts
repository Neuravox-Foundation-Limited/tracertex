import { describe, expect, it } from "vitest";
import type { WriterProfile, WritingSession } from "../editor/eventTypes";
import { FORMAL_PROSE, PASTED_REPORT } from "../../worker/fixtures/writerSamples";
import { filterRunningProse, notProse, runningProse, unwrapLines } from "./prose";
import { buildRhythmProfile } from "./rhythm";
import { buildStyleFingerprint, MIN_REGISTER_WORDS, needsEvidenceRefresh, refreshEvidence, selectExemplars } from "./styleFingerprint";

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const profile = { id: "profile", version: 1, createdAt: "2026-01-01", updatedAt: "2026-01-01", sampleSessions: 2, sampleWords: 400, sampleEvents: 20, interaction: { medianInputIntervalMs: 0, inputIntervalDistribution: [], medianBurstLength: 0, burstLengthDistribution: [], medianPauseMs: 0, pauseDistribution: [], deletionRate: 0, replacementRate: 0, cursorReturnRate: 0, selectionRate: 0, undoRate: 0 }, linguistic: { meanSentenceWords: 15, sentenceLengthDistribution: [], meanParagraphWords: 70, paragraphLengthDistribution: [], punctuationFrequency: {}, commonWords: [], commonPhrases: [] }, composition: { sentenceRevisionRate: 0, paragraphRevisionRate: 0, expansionRate: 0, compressionRate: 0, phraseReplacementRate: 0 }, confidence: { overall: 37, interaction: 37, linguistic: 37, composition: 37, explanation: "Measured" } } satisfies WriterProfile;
const session = (id: string, taskType: WritingSession["taskType"], text: string): WritingSession => ({ id, promptId: id, prompt: "Prompt", taskType, startedAt: "2026-01-01", completedAt: "2026-01-01", startingDocument: "", finalDocument: text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true });
const informal = "I walked to the market before the rain started, and I bought more than I meant to because the stall near the gate had mangoes again. ".repeat(4).trim();
const sample = (id: string, register: "formal" | "informal", text: string, kind?: "written" | "spoken" | "edited") => ({ id, register, kind, text, createdAt: "2026-02-01" });

describe("running prose filter", () => {
  it("says why a line is not prose", () => {
    expect(notProse("Summary of findings")).toBe("heading");
    expect(notProse("## A longer heading that runs to more than eight words in all")).toBe("heading");
    expect(notProse("- Loans per head are the wrong measure for a small branch.")).toBe("list");
    expect(notProse("2. Ask the readers what they came for and whether they found it.")).toBe("list");
    expect(notProse("Branch    Loans    Visits")).toBe("table");
    expect(notProse("North | 1,204 | 3,310")).toBe("table");
    expect(notProse("Figure 2: Visits by branch, spring term.")).toBe("caption");
    expect(notProse("Harlow, J. M., & Pettifer, D. (2024). Measuring what libraries do. Journal of Public Reading, 8(2), 14–29.")).toBe("reference");
    expect(notProse("It did not last.")).toBe("short");
    expect(notProse("The council compared loans per head across the district and concluded that")).toBe("no_sentence_end");
    expect(notProse("That conclusion does not survive a visit to either of the two branches.")).toBeUndefined();
  });

  it("rejoins lines broken at a fixed width, even with no blank line after a heading", () => {
    const lines = PASTED_REPORT.split("\n");
    const unwrapped = unwrapLines(lines);
    expect(unwrapped).toContain("Summary of findings");
    expect(unwrapped.some((line) => line.startsWith("A town library is judged too often") && line.endsWith("borrowed nothing at all."))).toBe(true);
    expect(unwrapped.length).toBeLessThan(lines.length - 8);
  });

  it("keeps the paragraphs of a pasted report and drops its headings, lists, table, caption and reference", () => {
    const report = filterRunningProse(PASTED_REPORT);
    // Three paragraphs. One of them is kept in two pieces, because a wrapped line happened to end on a full stop.
    expect(report.linesKept).toBe(4);
    expect(report.wordsAfter).toBe(words(PASTED_REPORT.split("\n").filter((line) => /^(?:A town|better|when they|dominate|an afternoon|When the council|across|That conclusion|schools|tables|The review should|closure|because|building)/.test(line)).join(" ")));
    for (const gone of ["Branch Libraries Review", "Key points", "Loans per head", "Count visits", "1,204", "Figure 2", "Harlow", "Next steps"]) expect(report.text, gone).not.toContain(gone);
    for (const kept of ["A town library is judged too often", "That conclusion does not survive a visit.", "from one week to the next."]) expect(report.text).toContain(kept);
    expect(report.dropped.heading).toBeGreaterThanOrEqual(5);
    expect(report.dropped.list).toBe(6);
    expect(report.dropped.table).toBe(2);
    expect(report.dropped.caption).toBe(1);
    expect(report.dropped.reference).toBe(1);
    expect(report.wordsAfter).toBeLessThan(report.wordsBefore);
    expect(runningProse(FORMAL_PROSE)).toBe(FORMAL_PROSE);
  });

  it("changes what the writer's rhythm measures: fragments no longer count as sentences", () => {
    const before = buildRhythmProfile([PASTED_REPORT]); const after = buildRhythmProfile([runningProse(PASTED_REPORT)]);
    expect(before.lengthQuantiles.p50).toBeLessThan(12);
    expect(before.shortSentenceShare).toBeGreaterThan(.3);
    expect(after.lengthQuantiles.p50).toBeGreaterThan(20);
    expect(after.shortSentenceShare).toBeLessThan(.2);
  });
});

describe("evidence by register and kind", () => {
  it("measures rhythm on running prose, so a messy paste and its clean text give the same writer", () => {
    const messy = buildStyleFingerprint([], profile, undefined, [sample("a", "formal", `${PASTED_REPORT}\n${FORMAL_PROSE}`)]);
    expect(messy.statistics.rhythm!.lengthQuantiles.p50).toBeGreaterThan(20);
    expect(messy.statistics.rhythm!.shortSentenceShare).toBeLessThan(.2);
    for (const excerpt of messy.representativeExcerpts) for (const gone of ["Key points", "Figure 2", "Harlow", "1,204"]) expect(excerpt.text).not.toContain(gone);
  });

  it("keeps a rhythm profile per register and only for a register with about 300 words of prose", () => {
    const fingerprint = buildStyleFingerprint([session("p", "personal", informal)], profile, undefined, [sample("f", "formal", FORMAL_PROSE)]);
    expect(words(FORMAL_PROSE)).toBeGreaterThanOrEqual(MIN_REGISTER_WORDS);
    expect(words(informal)).toBeLessThan(MIN_REGISTER_WORDS);
    expect(Object.keys(fingerprint.statistics.rhythmByRegister!)).toEqual(["formal"]);
    expect(fingerprint.statistics.rhythmByRegister!.formal!.lengthQuantiles.p50).toBe(buildRhythmProfile([FORMAL_PROSE]).lengthQuantiles.p50);
    expect(fingerprint.statistics.evidenceWords).toEqual({ writtenFormal: words(FORMAL_PROSE), writtenInformal: words(informal), editedFormal: 0, editedInformal: 0, spoken: 0 });
  });

  it("never lets a spoken transcript feed rhythm, voice, punctuation or the excerpts shown as examples", () => {
    const transcript = "so um the thing is we went to the depot and it was shut. it was shut again. you know. it was shut. and then we went back. short bits. all short. ".repeat(12);
    const without = buildStyleFingerprint([], profile, undefined, [sample("f", "formal", FORMAL_PROSE)]);
    const withSpeech = buildStyleFingerprint([], profile, undefined, [sample("f", "formal", FORMAL_PROSE), sample("t", "informal", transcript, "spoken")]);
    expect(withSpeech.statistics.rhythm).toEqual(without.statistics.rhythm);
    expect(withSpeech.statistics.rhythmByRegister).toEqual(without.statistics.rhythmByRegister);
    expect(withSpeech.statistics.voice).toEqual(without.statistics.voice);
    expect(withSpeech.statistics.punctuationFrequency).toEqual(without.statistics.punctuationFrequency);
    expect(withSpeech.representativeExcerpts.some((excerpt) => excerpt.sessionId === "t")).toBe(false);
    expect(selectExemplars("Yesterday I felt tired and my day went slowly.", withSpeech).some((excerpt) => excerpt.text.includes("depot"))).toBe(false);
    expect(withSpeech.statistics.evidenceWords!.spoken).toBeGreaterThan(200);
    expect(withSpeech.statistics.evidenceWords!.writtenInformal).toBe(0);
    // Edited speech is prose the user stands behind, and counts as written evidence of its own kind.
    const edited = buildStyleFingerprint([], profile, undefined, [sample("e", "formal", FORMAL_PROSE, "edited")]);
    expect(edited.statistics.evidenceWords).toMatchObject({ writtenFormal: 0, editedFormal: words(FORMAL_PROSE) });
    expect(edited.statistics.rhythmByRegister!.formal).toBeDefined();
  });

  it("refreshes a fingerprint built under older rules and leaves a current one alone", () => {
    const current = buildStyleFingerprint([], profile, undefined, [sample("f", "formal", PASTED_REPORT + "\n" + FORMAL_PROSE)]);
    expect(needsEvidenceRefresh(current)).toBe(false);
    const old = { ...current, statistics: { ...current.statistics, rhythm: buildRhythmProfile([PASTED_REPORT]), rhythmByRegister: undefined, evidenceWords: undefined, evidenceVersion: undefined } };
    expect(needsEvidenceRefresh(old)).toBe(true);
    expect(old.statistics.rhythm.lengthQuantiles.p50).toBeLessThan(12);
    const refreshed = refreshEvidence(old, [], [sample("f", "formal", PASTED_REPORT + "\n" + FORMAL_PROSE)]);
    expect(refreshed.statistics.rhythm).toEqual(current.statistics.rhythm);
    expect(needsEvidenceRefresh(refreshed)).toBe(false);
    expect(refreshed.version).toBe(old.version);
  });
});
