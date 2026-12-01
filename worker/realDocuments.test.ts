import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { FORMAL_SAMPLE } from "./fixtures/writerSamples";
import { MEMO_BLANK_LINES, MEMO_HEADER, MEMO_REFERENCES, MEMO_SINGLE_BREAKS } from "./fixtures/memoBenchmark";
import { extractProtectedTerms, missingProtectedTerms } from "./styleGuards";
import { splitDraftIntoSections, transformWithProfile } from "./styleTransformer";

/**
 * Regression tests for the defects found on the first real pasted document
 * (1 December 2026). The fixture reproduces that document's structure with
 * invented content. One describe block per defect.
 */

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
// The memo is formal. The writer needs formal prose on record before the engine may change how its sentences are built.
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE]);

const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/** Moves the first sentence of each multi-sentence paragraph to its end: a real change that alters no claim. */
const rotate = (passage: string) => passage.split("\n\n").map((paragraph) => { const sentences = paragraph.split(/(?<=[.!?])\s+/); return sentences.length > 1 ? [...sentences.slice(1), sentences[0]!].join(" ") : paragraph; }).join("\n\n");

/** The model stand-in. The faithfulness judge finds nothing and the style judge prefers text A, which `first` makes the rewrite. */
const answer = (prompt: string, structural: (passage: string) => string) => prompt.startsWith("PASS 1") ? structural(tagged(prompt, "passage")) : prompt.startsWith("PASS 2") ? tagged(prompt, "current_draft") : prompt.startsWith("FAITHFULNESS CHECK") ? '{"flags":[]}' : prompt.startsWith("STYLE JUDGE") ? '{"closer":"A","confidence":0.8}' : "";
function fakeAi(structural: (passage: string) => string) {
  const run = vi.fn(async (_model: string, options: unknown) => ({ response: answer(promptOf(options), structural) }));
  return { ai: { run } as unknown as Ai, run };
}
const candidateFirst = { random: () => 0 };

afterEach(() => { vi.restoreAllMocks(); });

describe("defect 2: protected terms never span a line break", () => {
  it.each([["blank lines", MEMO_BLANK_LINES], ["single line breaks", MEMO_SINGLE_BREAKS]])("extracts no term containing a line break (%s)", (_name, memo) => {
    const terms = extractProtectedTerms(memo);
    expect(terms.filter((term) => /[\r\n]/.test(term))).toEqual([]);
    // The names on either side of each break are still protected, whole.
    for (const name of ["Six Month Leak Detection Pilot", "Technical Adviser", "District Metering Rapid Trial"]) expect(terms).toContain(name);
  });

  it("gives a document no protected term that its own sections do not have", () => {
    for (const memo of [MEMO_BLANK_LINES, MEMO_SINGLE_BREAKS]) {
      const sectionTerms = new Set(splitDraftIntoSections(memo).flatMap((section) => extractProtectedTerms(section.source)));
      expect(extractProtectedTerms(memo).filter((term) => !sectionTerms.has(term))).toEqual([]);
      expect(missingProtectedTerms(memo, memo)).toEqual([]);
    }
  });
});

describe("defect 3: sentence openers are not names", () => {
  const terms = extractProtectedTerms(MEMO_BLANK_LINES);

  it("does not protect a capitalised word that only opens a sentence, a line or a clause after a colon", () => {
    for (const opener of ["Screen", "Agree", "Test", "Complete", "Do", "Make", "Proposal", "Preferred", "Subject", "Only", "By", "In", "From", "Listening", "Smart", "Earlier", "Household", "Nobody", "Installation", "Equipment", "Each"]) expect(terms, opener).not.toContain(opener);
  });

  it("keeps acronyms, multi-word names and words capitalised inside a sentence", () => {
    for (const name of ["WRF", "TWA", "NMI", "IP", "AI", "US$2 million", "Harbour Cities Network", "Regional Water Regulator", "Northmere Institute of Hydraulics", "Taviran", "Dutch", "Portuguese", "Delta", "March", "Lindqvist", "Marsh", "Varga"]) expect(terms, name).toContain(name);
  });

  it("does not truncate a name at an acronym, an \"and\" or a possessive", () => {
    for (const name of ["Trusted AI", "Clean Networks and Resilient Supply Partnership", "Ministry of Infrastructure and Coastal Planning", "NMI LeakSense"]) expect(terms, name).toContain(name);
    for (const fragment of ["Trusted", "Clean Networks", "Resilient Supply Partnership", "Ministry of Infrastructure", "Coastal Planning"]) expect(terms, fragment).not.toContain(fragment);
    expect(extractProtectedTerms("The review drew on Northmere Institute's field data and on Tavira's own records.")).toEqual(["Northmere Institute", "Tavira"]);
    // Two separate names joined by "and" stay two names.
    expect(extractProtectedTerms("Crews in Lisbon and Porto took part.")).toEqual(["Lisbon", "Porto"]);
  });

  it("lets an imperative sentence be rebuilt", () => {
    const source = "Weeks 3-8: Agree targets for loss, cost and upkeep with the NMI team.";
    expect(missingProtectedTerms(source, "Weeks 3-8: With the NMI team, settle targets for loss, cost and upkeep.")).toEqual([]);
  });
});

describe("defect 4: reference lists and memo headers are preserved without a model call", () => {
  it("recognises reference headings by what they are about, numbered or not", () => {
    for (const heading of ["Selected references", "References", "7. References", "Works cited", "Sources", "Bibliography", "Reference list", "## Selected References", "Sources:", "References and further reading"]) {
      const sections = splitDraftIntoSections(`Opening paragraph that says something plain about the pilot.\n\n${heading}\n\nMarsh, T. (2024). A Study. Some Journal, 1(2), 3–4.\n\nVarga, E. (2025). Another Study.`);
      expect(sections.at(-1), heading).toMatchObject({ kind: "references", preserve: true, heading });
      expect(sections.at(-1)!.body).toContain("Another Study.");
    }
    for (const heading of ["Sources of funding", "Data sources", "Reference architecture"]) expect(splitDraftIntoSections(`${heading}\n\nA paragraph of ordinary prose follows this heading here.`).every((section) => section.kind === "prose"), heading).toBe(true);
  });

  it("keeps the memo header as one preserved block and the whole reference list as another", () => {
    const sections = splitDraftIntoSections(MEMO_BLANK_LINES);
    expect(sections[0]).toMatchObject({ kind: "header", preserve: true, heading: undefined });
    expect(sections[0]!.source).toBe(MEMO_HEADER);
    expect(sections.at(-1)).toMatchObject({ kind: "references", preserve: true, heading: "Selected references" });
    expect(sections.at(-1)!.source).toBe(MEMO_REFERENCES);
    expect(sections.filter((section) => section.preserve)).toHaveLength(2);
    expect(sections.some((section) => !section.heading && !section.body)).toBe(false);
  });

  it("sends neither to the model and returns both verbatim", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ai, run } = fakeAi(rotate);
    const result = await transformWithProfile(ai, MEMO_BLANK_LINES, profile, fingerprint, candidateFirst);
    expect(result.transformed.startsWith(`${MEMO_HEADER}\n\n1. Options on the table\n\n`)).toBe(true);
    expect(result.transformed.endsWith(MEMO_REFERENCES)).toBe(true);
    const prompts = run.mock.calls.map(([, options]) => promptOf(options)).join("\n");
    for (const preserved of ["Programme Director", "Technical Adviser", "Okonjo", "Journal of Urban Water Systems", "Founding Statement"]) expect(prompts, preserved).not.toContain(preserved);
    expect(result.sections.filter((section) => section.outcome === "preserved").map((section) => section.modelCalls)).toEqual([0, 0]);
    expect(run.mock.calls.length).toBeLessThanOrEqual(6 * 4);
  });
});

describe("defect 5: sectioning does not depend on blank lines", () => {
  const shape = (memo: string) => splitDraftIntoSections(memo).map((section) => ({ kind: section.kind, heading: section.heading, body: section.kind === "prose" ? section.body : undefined, words: wordCount(section.body) }));

  it("gives the same sections for blank-line and single-line-break documents", () => {
    expect(shape(MEMO_SINGLE_BREAKS)).toEqual(shape(MEMO_BLANK_LINES));
    const sections = splitDraftIntoSections(MEMO_SINGLE_BREAKS);
    expect(sections.map((section) => section.kind)).toEqual(["header", "prose", "prose", "prose", "prose", "prose", "prose", "references"]);
    expect(sections.slice(1, 7).map((section) => section.heading)).toEqual(["1. Options on the table", "2. How this serves WRF", "3. Who does what", "4. Pilot: District Metering Rapid Trial", "5. What could go wrong", "6. What early progress looks like"]);
    expect(sections.slice(1, 7).every((section) => wordCount(section.body) > 30 && wordCount(section.body) <= 250)).toBe(true);
  });

  it("keeps a paragraph that an editor hard-wrapped as one paragraph", () => {
    const wrapped = "The utility already logs pressure across the northern districts and has done so\nsince the first network survey, which gives the pilot a baseline that most\ncomparable schemes have had to build from nothing at considerable cost.";
    const sections = splitDraftIntoSections(`1. Background\n\n${wrapped}\n\nA second paragraph follows.`);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.body).toBe(`${wrapped.replace(/\n/g, " ")}\n\nA second paragraph follows.`);
  });

  it.each([["blank lines", MEMO_BLANK_LINES, "\n\n"], ["single line breaks", MEMO_SINGLE_BREAKS, "\n"]])("returns the output in the writer's own line-break convention (%s)", async (_name, memo, paragraphBreak) => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ai } = fakeAi(rotate);
    const result = await transformWithProfile(ai, memo, profile, fingerprint, candidateFirst);
    expect(result.transformed).not.toBe(memo);
    expect(result.transformed.includes("\n\n")).toBe(paragraphBreak === "\n\n");
    expect(result.transformed.split(paragraphBreak)).toHaveLength(memo.split(paragraphBreak).length);
    for (const heading of ["1. Options on the table", "4. Pilot: District Metering Rapid Trial", "Selected references"]) expect(result.transformed).toContain(`${paragraphBreak}${heading}${paragraphBreak}`);
    expect(result.sections.filter((section) => section.outcome !== "preserved")).toHaveLength(6);
    expect(result.diagnostics.globalValidation).toMatchObject({ protectedFactFailures: 0, hardFailures: 0 });
  });

  it("returns a document untouched, break for break, when nothing is rewritten", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const memo of [MEMO_BLANK_LINES, MEMO_SINGLE_BREAKS, MEMO_BLANK_LINES.replace(/\n\n/g, "\r\n")]) {
      const result = await transformWithProfile(fakeAi((passage) => passage).ai, memo, profile, fingerprint);
      expect(result.transformed).toBe(memo.replace(/\r\n/g, "\n"));
    }
  });
});

describe("defect 6: failure is no longer all or nothing", () => {
  // The date in the second section is written across its heading and body, so
  // only the whole document can see it. A rewrite that moves the day and year
  // away from the start of the body passes its own section and breaks the date.
  const first = "The demonstrator would take three validated technologies from prototype to certified product over 24 months. Exchange rate volatility is a third risk, because imported components are priced in US dollars.";
  const firstRebuilt = "Over 24 months, the demonstrator would take three validated technologies from prototype to certified product. Because imported components are priced in US dollars, exchange rate volatility is a third risk.";
  const second = "14, 2026 is the date on which the review board meets. The board then reports to the steering group within one week.";
  const secondRebuilt = "The review board meets on the date 14, 2026. Within one week the board then reports to the steering group.";
  const document = `Delivery plan\n\n${first}\n\nBoard review: May\n\n${second}`;

  it("reverts only the section responsible for a global failure and returns the rest", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { ai } = fakeAi((passage) => passage === first ? firstRebuilt : passage === second ? secondRebuilt : passage);
    const result = await transformWithProfile(ai, document, profile, fingerprint, candidateFirst);
    expect(result.transformed).toBe(`Delivery plan\n\n${firstRebuilt}\n\nBoard review: May\n\n${second}`);
    expect(result.sections.map((section) => section.outcome)).toEqual(["transformed", "kept_as_source"]);
    expect(result.sections[1]).toMatchObject({ index: 1, hasHeading: true, keptReason: "GLOBAL_VALIDATION", wordCount: wordCount(second) });
    expect(result.sections[0]!.scores).toMatchObject({ meaning: expect.any(Number), style: expect.any(Number), fluency: expect.any(Number), movement: expect.any(Number), total: expect.any(Number) });
    expect(result.sections[1]!.scores).toBeUndefined();
    expect(result.diagnostics).toMatchObject({ revertedSections: 1, globalValidation: { protectedFactFailures: 0, hardFailures: 0 } });
    // Metadata only in the logs.
    const logged = [...warn.mock.calls, ...errors.mock.calls].map((call) => String(call[0])).join("\n");
    expect(logged).toContain("GLOBAL_VALIDATION_REVERTED");
    for (const word of ["demonstrator", "review board", "steering"]) expect(logged).not.toContain(word);
  });

  it("returns a document the model left as written, marked close to source, instead of failing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await transformWithProfile(fakeAi((passage) => passage).ai, MEMO_BLANK_LINES, profile, fingerprint);
    expect(result.closeToSource).toBe(true);
    expect(result.transformed).toBe(MEMO_BLANK_LINES);
    expect(result.sections.map((section) => section.outcome)).toEqual(["preserved", ...Array<string>(6).fill("close_to_source"), "preserved"]);
  });

  it("keeps a section as source when the model stalls on it, and still returns the others", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const stalled = splitDraftIntoSections(MEMO_BLANK_LINES)[2]!.body;
    const run = vi.fn(async (_model: string, options: unknown) => {
      const prompt = promptOf(options);
      if (prompt.includes(stalled.slice(0, 60))) throw new Error("MODEL_CALL_TIMEOUT");
      return { response: answer(prompt, rotate) };
    });
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, candidateFirst);
    expect(result.sections[2]).toMatchObject({ outcome: "kept_as_source", keptReason: "NO_MODEL_OUTPUT" });
    expect(result.transformed).toContain(stalled);
    expect(result.sections.filter((section) => section.keptReason === "NO_MODEL_OUTPUT")).toHaveLength(1);
    expect(result.transformed).not.toBe(MEMO_BLANK_LINES);
  });

  it("reports metadata for every section and no text", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await transformWithProfile(fakeAi(rotate).ai, MEMO_SINGLE_BREAKS, profile, fingerprint, candidateFirst);
    expect(result.sections.map((section) => section.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(result.sections.map((section) => section.hasHeading)).toEqual([false, true, true, true, true, true, true, true]);
    for (const section of result.sections) expect(Object.keys(section).every((key) => ["index", "hasHeading", "wordCount", "outputWordCount", "outcome", "keptReason", "closeReason", "modelCalls", "scores", "passive", "faithfulness", "styleJudge", "voiceAlignment", "refusedGates"].includes(key))).toBe(true);
    const serialised = JSON.stringify(result.sections);
    for (const word of ["Tavira", "leak", "WRF", "Okonjo"]) expect(serialised).not.toContain(word);
  });
});
