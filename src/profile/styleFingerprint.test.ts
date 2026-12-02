import { describe, expect, it } from "vitest";
import type { WriterProfile, WritingSession } from "../editor/eventTypes";
import { buildRhythmProfile, openingType } from "./rhythm";
import { buildStyleFingerprint, EXEMPLAR_WORD_BUDGET, excerptFrom, excerptsFrom, heuristicExemplarRetriever, rhythmSourceTexts, selectExemplars } from "./styleFingerprint";

const profile = { id: "profile", version: 1, createdAt: "2026-01-01", updatedAt: "2026-01-01", sampleSessions: 4, sampleWords: 700, sampleEvents: 20, interaction: { medianInputIntervalMs: 0, inputIntervalDistribution: [], medianBurstLength: 0, burstLengthDistribution: [], medianPauseMs: 0, pauseDistribution: [], deletionRate: 0, replacementRate: 0, cursorReturnRate: 0, selectionRate: 0, undoRate: 0 }, linguistic: { meanSentenceWords: 15, sentenceLengthDistribution: [], meanParagraphWords: 70, paragraphLengthDistribution: [], punctuationFrequency: {}, commonWords: [], commonPhrases: [] }, composition: { sentenceRevisionRate: 0, paragraphRevisionRate: 0, expansionRate: 0, compressionRate: 0, phraseReplacementRate: 0 }, confidence: { overall: 37, interaction: 37, linguistic: 37, composition: 37, explanation: "Measured" } } satisfies WriterProfile;
const session = (id: string, taskType: WritingSession["taskType"], eligible = true): WritingSession => ({ id, promptId: id, prompt: "Prompt", taskType, startedAt: "2026-01-01", completedAt: "2026-01-01", startingDocument: "", finalDocument: `${"I explain this point with a careful example and because the evidence matters. ".repeat(8)}`, events: [], metrics: {} as WritingSession["metrics"], styleEligible: eligible });

describe("style fingerprint", () => {
  it("uses only genuine eligible calibration writing and selects excerpts", () => {
    const fingerprint = buildStyleFingerprint([session("a", "explanation"), session("fixture", "argument", false)], profile);
    expect(fingerprint.sourceSessionIds).toEqual(["a"]);
    expect(fingerprint.representativeExcerpts[0]?.sessionId).toBe("a");
  });
  it("versions fingerprints when new eligible writing arrives", () => {
    const first = buildStyleFingerprint([session("a", "explanation")], profile);
    const next = buildStyleFingerprint([session("a", "explanation"), session("b", "argument")], profile, first);
    expect(next.version).toBe(2);
    expect(next.sourceSessionIds).toContain("b");
  });
  it("retrieves genuine examples in a task/register-aware order", () => {
    const fingerprint = buildStyleFingerprint([session("explain", "explanation"), session("argue", "argument")], profile);
    // Both are formal writing. Which comes first is a seeded random draw, not a match on what the draft is about.
    expect(heuristicExemplarRetriever.retrieve("The policy should improve delivery.", fingerprint, 4).map((item) => item.taskType).sort()).toEqual(["argument", "explanation"]);
  });
  it("keeps punctuation and sentence boundaries in exemplars", () => {
    const text = "A budget is not a list of what you want to spend. It is a decision about what matters, made before the money arrives. When a household writes one down, three things usually happen: the fixed costs become visible, the small leaks become visible, and the argument finally has something concrete to point at. Most people skip the second step.";
    const excerpt = excerptFrom(text);
    expect(excerpt).toContain("spend. It is a decision about what matters, made before");
    expect(excerpt).toContain("happen: the fixed costs");
    expect(excerptFrom(`${text} ${text} ${text}`, 60).split(/\s+/).length).toBeLessThanOrEqual(70);
  });
  it("orders exemplars for a formal draft and leaves the personal sample out when others exist", () => {
    const fingerprint = buildStyleFingerprint([session("personal", "personal"), session("revise", "revision"), session("explain", "explanation"), session("argue", "argument")], profile);
    const formal = heuristicExemplarRetriever.retrieve("The policy should therefore improve delivery.", fingerprint, 4).map((item) => item.taskType);
    expect([...formal].sort()).toEqual(["argument", "explanation", "revision"]);
    expect(heuristicExemplarRetriever.retrieve("Yesterday I felt tired and my day went slowly.", fingerprint, 4)[0]?.taskType).toBe("personal");
    const thin = buildStyleFingerprint([session("personal", "personal"), session("argue", "argument")], profile);
    expect(heuristicExemplarRetriever.retrieve("The policy should improve delivery.", thin, 4).map((item) => item.taskType).sort()).toEqual(["argument", "personal"]);
  });
  it("measures actionable sentence rhythm from genuine writing only", () => {
    const authored = "Short claim. This second sentence is a good deal longer and carries a subordinate clause, because the writer chains ideas. When pressed, the writer opens with a clause. However, connectives appear too. In practice the lengths vary widely from one sentence to the next, which is the point; nothing settles.";
    const rhythm = buildRhythmProfile([authored]);
    expect(rhythm.sentenceCount).toBe(5);
    expect(rhythm.lengthQuantiles.p10).toBeLessThan(rhythm.lengthQuantiles.p90);
    expect(rhythm.shortSentenceShare).toBeCloseTo(.6);
    expect(rhythm.adjacentLengthDelta).toBeGreaterThan(5);
    expect(rhythm.openingTypes).toMatchObject({ subordinate: .2, connective: .2, prepositional: .2 });
    expect(rhythm.marksPer100Words.semicolon).toBeGreaterThan(0);
    expect(openingType("Nothing else is funded.")).toBe("subject");
    expect(openingType("Building on this, the group met.")).toBe("participial");
    const fingerprint = buildStyleFingerprint([session("a", "explanation"), session("fixture", "argument", false)], profile);
    expect(fingerprint.statistics.rhythm?.sentenceCount).toBe(8);
    // Revision tasks begin from supplied prose, so they inform rhythm only as a last resort.
    const withRevision = [session("a", "explanation"), session("b", "argument"), { ...session("r", "revision"), finalDocument: "Supplied passage text that the writer only edited lightly." }];
    expect(rhythmSourceTexts(withRevision)).toHaveLength(2);
    expect(rhythmSourceTexts([withRevision[2]!])).toHaveLength(1);
  });

  const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;
  const long = (opening: string, sentences = 30) => Array.from({ length: sentences }, (_, index) => `${opening} number ${index + 1} sets out one plain point, and it does so in about twenty words every single time.`).join(" ");
  const sample = (id: string, register: "formal" | "informal", text: string) => ({ id, register, text, createdAt: "2026-02-01" });

  it("takes several whole-sentence excerpts from every session, spread across the text", () => {
    const excerpts = excerptsFrom(long("Sentence"), 3);
    expect(excerpts).toHaveLength(3);
    expect(excerpts[0]).toContain("number 1 sets");
    expect(excerpts[2]).toContain("number 30 sets");
    for (const excerpt of excerpts) { expect(wordsIn(excerpt)).toBeLessThanOrEqual(110); expect(excerpt).toMatch(/\.$/); }
    const fingerprint = buildStyleFingerprint([{ ...session("a", "explanation"), finalDocument: long("Explanation") }, { ...session("b", "argument"), finalDocument: long("Argument") }], profile);
    expect(fingerprint.representativeExcerpts.filter((excerpt) => excerpt.sessionId === "a")).toHaveLength(3);
    expect(fingerprint.representativeExcerpts.filter((excerpt) => excerpt.sessionId === "b")).toHaveLength(3);
    // Confidence counts sources, not excerpts.
    expect(fingerprint.confidence.exemplars).toBe(40);
  });

  it("puts up to about 600 words of the writer in front of the model, register first and variety second", () => {
    const fingerprint = buildStyleFingerprint([{ ...session("personal", "personal"), finalDocument: long("Story") }, { ...session("explain", "explanation"), finalDocument: long("Explanation") }, { ...session("argue", "argument"), finalDocument: long("Argument") }], profile, undefined, [sample("report", "formal", long("Report", 40)), sample("note", "informal", long("Note"))]);
    const formal = selectExemplars("The policy should therefore improve delivery.", fingerprint);
    const total = formal.reduce((sum, excerpt) => sum + wordsIn(excerpt.text), 0);
    expect(total).toBeGreaterThan(450);
    expect(total).toBeLessThanOrEqual(EXEMPLAR_WORD_BUDGET);
    // A formal draft sees formal writing only: the pasted sample and the formal calibration tasks.
    expect(new Set(formal.map((excerpt) => excerpt.sessionId))).toEqual(new Set(["report", "argue", "explain"]));
    // Inside the register the draw is random by seed: the same seed gives the same examples, another seed another order.
    expect(selectExemplars("The policy should therefore improve delivery.", fingerprint, undefined, 7)).toEqual(selectExemplars("The policy should therefore improve delivery.", fingerprint, undefined, 7));
    const orders = new Set([1, 2, 3, 4, 5, 6].map((seed) => selectExemplars("The policy should therefore improve delivery.", fingerprint, undefined, seed).map((excerpt) => excerpt.sessionId).slice(0, 3).join(",")));
    expect(orders.size).toBeGreaterThan(1);
    // The examples do not depend on what the draft is about, only on its register and the seed.
    expect(selectExemplars("The council should therefore fund the harbour repairs.", fingerprint, undefined, 7).map((excerpt) => excerpt.text)).toEqual(selectExemplars("The policy should therefore improve delivery.", fingerprint, undefined, 7).map((excerpt) => excerpt.text));
    expect(formal.some((excerpt) => excerpt.sessionId === "personal" || excerpt.sessionId === "note")).toBe(false);
    // One excerpt from each source before a second from any.
    expect(new Set(formal.slice(0, 3).map((excerpt) => excerpt.sessionId)).size).toBe(3);
    const informal = selectExemplars("Yesterday I felt tired and my day went slowly.", fingerprint);
    expect(informal.slice(0, 2).map((excerpt) => excerpt.sessionId).sort()).toEqual(["note", "personal"]);
  });

  it("treats pasted samples as language evidence only", () => {
    const sessions = [session("a", "explanation"), session("b", "argument")];
    const passive = "The report was written in March. The figures were checked twice. The plan was approved by the board. The budget was agreed in April. The site was chosen early. The work was finished on time.";
    const without = buildStyleFingerprint(sessions, profile);
    const withSample = buildStyleFingerprint(sessions, profile, undefined, [sample("s1", "formal", `${passive} ${passive}`)]);
    expect(withSample.sourceSampleIds).toEqual(["s1"]);
    expect(withSample.sourceSessionIds).toEqual(["a", "b"]);
    expect(withSample.sourceWordCount).toBeGreaterThan(without.sourceWordCount);
    expect(withSample.statistics.rhythm!.sentenceCount).toBeGreaterThan(without.statistics.rhythm!.sentenceCount);
    expect(without.statistics.voice).toMatchObject({ passiveSentences: 0, passiveShare: 0 });
    expect(withSample.statistics.voice!.passiveShare).toBeGreaterThan(.3);
    // What comes from recorded sessions through the Writer Profile is untouched.
    expect(withSample.statistics.meanSentenceWords).toBe(without.statistics.meanSentenceWords);
    expect(withSample.statistics.meanParagraphWords).toBe(without.statistics.meanParagraphWords);
  });
});
