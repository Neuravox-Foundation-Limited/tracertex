import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, ThinkingProfile, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { PRONOUN_SLIP, SEQUENCE_SLIP } from "./fixtures/meaningSlips";
import { FORMAL_PROSE, FORMAL_SAMPLE } from "./fixtures/writerSamples";
import { boundariesChanged, measureDivision, overSplit } from "./styleForm";
import { assessSafety, fluencyPenalty, markerChanges, repeatedDemonstrativeOpenings, tailRestatements } from "./styleGuards";
import { buildFaithfulnessPrompt, buildStyleJudgePrompt, parseFaithfulness } from "./styleJudges";
import { architectureFor, buildHarmonisePrompt, buildStructuralPrompt, buildVoicePrompt, formRules, rhythmFor, thinkingBrief } from "./stylePrompts";
import { rankCandidates, safetyOptionsFor, transformWithProfile, VOICE_MEDIAN_DISTANCE } from "./styleTransformer";

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
/** A writer with mixed calibration writing and no long formal sample. */
const mixedWriter: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" });
/** The same writer after adding about 340 words of formal prose in long sentences. */
const formalWriter: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE]);
/** A writer known only from informal writing. */
const informalWriter: StyleFingerprint = buildStyleFingerprint(sessions.filter((item) => item.taskType === "personal"), { ...profile, id: "profile" }, undefined, [{ id: "note", register: "informal", kind: "written", text: "I walked to the market before the rain started, and I bought more than I meant to because the stall near the gate had mangoes again. ".repeat(12), createdAt: "2026-02-01" }]);
const thinkingProfile: ThinkingProfile = { sampleIds: ["talk"], sourceWordCount: 900, createdAt: "2026-02-01", observations: [{ aspect: "opening", observation: "States the conclusion first where a default writer builds up to it.", count: 7 }, { aspect: "connectives", observation: "Joins reasons with \"so\" rather than \"therefore\".", count: 11 }, { aspect: "words", observation: "Says \"use\" and \"start\" instead of \"utilise\" and \"commence\".", count: 5 }] };

const formalDraft = "The policy assessment therefore recommends targeted implementation across the programme, and the evidence from the first district supports that recommendation in every respect that the review examined. The framework was agreed with the regional offices before the assessment began, and the findings were shared with each of them at the end of the first quarter.";
const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
interface Fake { structural?: (passage: string) => string; voice?: (draft: string) => string; faithfulness?: (prompt: string) => string; style?: string; harmonise?: (prompt: string) => string }
function fakeAi(fake: Fake) {
  const run = vi.fn(async (_model: string, options: unknown) => {
    const prompt = promptOf(options);
    if (prompt.startsWith("PASS 1")) return { response: (fake.structural ?? ((passage) => passage))(tagged(prompt, "passage")) };
    if (prompt.startsWith("PASS 2")) return { response: (fake.voice ?? ((draft) => draft))(tagged(prompt, "current_draft")) };
    if (prompt.startsWith("FAITHFULNESS CHECK")) return { response: fake.faithfulness?.(prompt) ?? '{"flags":[]}' };
    if (prompt.startsWith("STYLE JUDGE")) return { response: fake.style ?? '{"closer":"A","confidence":0.8}' };
    if (prompt.startsWith("ONE VOICE")) return { response: fake.harmonise?.(prompt) ?? "" };
    return { response: "" };
  });
  return { ai: { run } as unknown as Ai, run, prompts: () => run.mock.calls.map(([, options]) => promptOf(options)) };
}
const candidateFirst = { random: () => 0 };

afterEach(() => { vi.restoreAllMocks(); });

describe("register-specific rhythm", () => {
  it("uses the rhythm of the draft's own register when the writer has about 300 words of prose in it", () => {
    expect(architectureFor(formalWriter, "formal")).toMatchObject({ basis: "matching_register", register: "formal" });
    expect(rhythmFor(formalWriter, "formal")).toEqual(formalWriter.statistics.rhythmByRegister!.formal);
    expect(rhythmFor(formalWriter, "formal")!.lengthQuantiles.p50).toBeGreaterThan(rhythmFor(formalWriter)!.lengthQuantiles.p50);
    expect(buildStructuralPrompt(formalDraft, formalWriter, "formal")).toContain(`median ${formalWriter.statistics.rhythmByRegister!.formal!.lengthQuantiles.p50})`);
  });

  it("uses all the written prose together for a draft of no clear register", () => {
    expect(architectureFor(formalWriter, "neutral")).toMatchObject({ basis: "combined" });
    expect(architectureFor(formalWriter, "neutral").rhythm).toEqual(formalWriter.statistics.rhythm);
  });

  it("keeps the source draft's sentence boundaries when the register has too little written evidence", () => {
    expect(architectureFor(informalWriter, "formal")).toEqual({ basis: "source_draft", register: "formal" });
    expect(architectureFor(mixedWriter, "formal").basis).toBe("source_draft");
    expect(architectureFor(undefined, "formal")).toEqual({ basis: "source_draft" });
    expect(safetyOptionsFor(informalWriter, "formal")).toMatchObject({ keepBoundaries: true });
    expect(safetyOptionsFor(formalWriter, "formal")).toMatchObject({ keepBoundaries: false, writerDivision: { p25: formalWriter.statistics.rhythmByRegister!.formal!.lengthQuantiles.p25 } });
  });
});

describe("no over-splitting", () => {
  const source = "The council compared loans across the district and concluded that the two smallest branches were failing, which a single visit would have shown to be wrong. Both branches sit beside primary schools and fill with children every afternoon, because the schools cannot provide tables for homework. A fairer review would begin with what each branch is for and would ask the people who use it what they came to find.";
  const chopped = "The council compared loans across the district. It concluded that the two smallest branches were failing. A single visit would have shown that to be wrong. Both branches sit beside primary schools. They fill with children every afternoon, because the schools cannot provide tables for homework. A fairer review would begin with what each branch is for. It would ask the people who use it what they came to find.";
  const writer = { p25: 20, shortSentenceShare: .06 };

  it("measures median sentence length and the share of short sentences", () => {
    expect(measureDivision(source)).toMatchObject({ sentences: 3 });
    expect(measureDivision(source).median).toBeGreaterThan(20);
    expect(measureDivision(chopped)).toMatchObject({ sentences: 7 });
    expect(measureDivision(chopped).median).toBeLessThan(12);
    expect(measureDivision("")).toEqual({ sentences: 0, median: 0, shortShare: 0 });
  });

  it("refuses a section whose median sentence length falls below the writer's lower quartile", () => {
    expect(overSplit(source, chopped, writer)).toContain("median of");
    expect(assessSafety(source, chopped, { writerDivision: writer }).valid).toBe(false);
    expect(assessSafety(source, chopped, { writerDivision: writer }).corrections.join(" ")).toContain("Rejoin the sentences that were split");
    // The same division is fine for a writer who writes that way.
    expect(overSplit(source, chopped, { p25: 6, shortSentenceShare: .5 })).toBeUndefined();
    expect(overSplit(source, source, writer)).toBeUndefined();
  });

  it("refuses a section with more short sentences than the writer writes, by more than the margin", () => {
    const fragments = "The council compared loans across the district and concluded that the two smallest branches were failing, which a single visit would have shown to be wrong. Both branches sit beside primary schools. They fill up every afternoon. The schools have no tables. A fairer review would begin with what each branch is for and would ask the people who use it what they came to find.";
    expect(overSplit(source, fragments, { p25: 5, shortSentenceShare: .06 })).toContain("eight words or fewer".replace("eight", "8"));
    expect(overSplit(source, fragments, { p25: 5, shortSentenceShare: .6 })).toBeUndefined();
  });

  it("does not hold a short source against a rewrite that left it alone", () => {
    const shortSource = "The depot was shut. We went back. Nobody had a key. It rained all day.";
    expect(overSplit(shortSource, "The depot was shut. We went back there. Nobody had a key. It rained all day.", writer)).toBeUndefined();
  });

  it("holds the source's sentence boundaries when there is no written evidence in the register", () => {
    expect(boundariesChanged(source, chopped)).toBe(true);
    expect(boundariesChanged(source, source.replace("concluded", "decided"))).toBe(false);
    expect(assessSafety(source, chopped, { keepBoundaries: true }).warnings.join(" ")).toContain("7 sentences where the source has 3");
    expect(assessSafety(source, source.replace("would begin", "would start"), { keepBoundaries: true }).valid).toBe(true);
  });

  it("penalises neighbouring sentences that open with the same demonstrative", () => {
    const followOns = "NSA develops storage equipment. This includes solar dryers. This includes sealed bins. This route is cheaper.";
    expect(repeatedDemonstrativeOpenings(followOns)).toBe(2);
    expect(repeatedDemonstrativeOpenings("This is the plan. The board agreed it. This was in March.")).toBe(0);
    // Two repeated openings cost 30. One of the follow-ons is also a short restatement, which costs 15 more.
    expect(fluencyPenalty(followOns).score).toBe(55);
    expect(fluencyPenalty(followOns).warnings.join(" ")).toContain("open with the same");
    // Counted only where the rewrite added them.
    expect(fluencyPenalty(followOns, followOns).score).toBe(100);
  });

  it("penalises a very short sentence that only restates the end of the one before", () => {
    const restated = "The grant pays for tooling and for certification of the finished dryers. The finished dryers. The board meets in March.";
    expect(tailRestatements(restated)).toBe(1);
    expect(tailRestatements("The grant pays for tooling. Trials come next. The board meets in March.")).toBe(0);
    expect(fluencyPenalty(restated).score).toBe(85);
    expect(fluencyPenalty(restated, restated).score).toBe(100);
  });

  it("records which gate refused a candidate, as codes with no text", async () => {
    const draft = "Drain the tank and check the valves; then refill it with clean water from the upper main. The crew covers pumps, seals, valves and gauges on every visit.";
    const bad = "Drain the tank and check the valves. Moreover, refill it with clean water from the upper main. However, the crew covers gauges, seals, valves and pumps on every visit.";
    const [score] = await rankCandidates(draft, [bad, draft], mixedWriter, undefined, "neutral");
    expect(score!.diagnostics.gates.sort()).toEqual(["CONTRAST", "LIST_ORDER", "SEQUENCE"]);
    const [, clean] = await rankCandidates(draft, [bad, draft], mixedWriter, undefined, "neutral");
    expect(clean!.diagnostics.gates).toEqual([]);
  });

  it("makes a chopped candidate ineligible in ranking, with follow-ons counted against fluency", async () => {
    const draft = "The assessment therefore recommends a wider review of the evidence before any closure, because the findings of the first review rested on a single measure. The framework for that review was agreed with the librarians, and the policy on closures was suspended until the review reports.";
    const followOns = "The assessment therefore recommends a wider review of the evidence. This comes before any closure. This is because the findings of the first review rested on a single measure. The framework for that review was agreed with the librarians. This meant the policy on closures was suspended until the review reports.";
    const [score] = await rankCandidates(draft, [followOns], formalWriter, undefined, "formal");
    expect(score).toMatchObject({ valid: false, eligible: false });
    expect(score!.diagnostics.formViolations).toBeGreaterThan(0);
    expect(score!.fluency).toBeLessThan(100);
  });
});

describe("sequence and connective fidelity", () => {
  it("refuses a sequence marker that is dropped or replaced by an additive or contrastive connective", () => {
    expect(markerChanges(SEQUENCE_SLIP.source, SEQUENCE_SLIP.slipped).join(" ")).toContain('A sequence marker was dropped or replaced: "then"');
    expect(assessSafety(SEQUENCE_SLIP.source, SEQUENCE_SLIP.slipped).valid).toBe(false);
    expect(markerChanges("Screen the sites first. After the visits, agree the terms before work begins, and finally sign.", "Screen the sites. Also agree the terms once work begins, and sign.").join(" ")).toMatch(/"first".*"finally".*"after".*"before"|"first"/);
    for (const [source, output] of [["Check the seals, then run the pump.", "Check the seals. However, run the pump."], ["Agree the price before the trial begins.", "Agree the price and begin the trial."], ["Next, test the valves.", "Also test the valves."]]) expect(markerChanges(source!, output!).join(" "), output).toContain("sequence marker");
  });

  it("lets a marker stay on its step when the sentence is rebuilt or split", () => {
    expect(markerChanges(SEQUENCE_SLIP.source, "Drain the tank and check the valves. Then refill it with clean water.")).toEqual([]);
    expect(markerChanges("Agree the price before the trial begins.", "Before the trial begins, agree the price.")).toEqual([]);
  });

  it("asks the faithfulness judge about changed connectives and unclear pronouns", () => {
    const prompt = buildFaithfulnessPrompt(["One."], ["One."]);
    expect(prompt).toContain('"connective": a connective changed the logical relation between two points');
    expect(prompt).toContain('"pronoun": an unclear pronoun reference was introduced');
    expect(parseFaithfulness('{"flags":[{"output":1,"kind":"connective"},{"output":2,"kind":"pronoun"}]}', 3, 3)).toEqual({ flags: [{ output: 0, source: undefined, kind: "connective" }, { output: 1, source: undefined, kind: "pronoun" }] });
    expect(formRules("Check the seals, then run the pump.", formalWriter)).toContain('Never drop one, and never put "moreover", "also" or "however" in its place');
    expect(formRules("Check the seals, then run the pump.", formalWriter)).toContain("do not replace it with \"they\" or \"it\" in a new sentence");
  });

  it("reverts an unclear pronoun that only the judge can see", async () => {
    // The split keeps every word and marker, so the deterministic gates pass it for a writer of short sentences.
    expect(assessSafety(PRONOUN_SLIP.source, PRONOUN_SLIP.slipped, { writerDivision: { p25: 4, shortSentenceShare: .5 } }).valid).toBe(true);
    const lead = "The council will publish the results in June, after the survey closes."; const leadRebuilt = "After the survey closes, the council will publish the results in June.";
    const source = `${lead} ${PRONOUN_SLIP.source} The stores had been counted twice in the spring.`;
    const { ai } = fakeAi({ structural: () => `${leadRebuilt} ${PRONOUN_SLIP.slipped} The stores had been counted twice in the spring.`, faithfulness: (prompt) => JSON.stringify({ flags: tagged(prompt, "rewrite").split("\n").filter((line) => PRONOUN_SLIP.marker.test(line)).map((line) => ({ output: Number(line.match(/^(\d+)\./)![1]), kind: "pronoun" })) }) });
    const result = await transformWithProfile(ai, source, profile, mixedWriter, candidateFirst);
    expect(result.transformed).not.toMatch(PRONOUN_SLIP.marker);
    expect(result.transformed).toContain(PRONOUN_SLIP.source);
    expect(result.transformed).toContain(leadRebuilt);
    expect(result.sections[0]!.faithfulness).toMatchObject({ status: "checked", flagged: 1, kinds: ["pronoun"] });
  });
});

describe("spoken evidence and the thinking profile", () => {
  const speaker: StyleFingerprint = { ...formalWriter, thinkingProfile };

  it("gives the voice pass the thinking profile, for emphasis, order, connectives and words only", () => {
    const brief = thinkingBrief(speaker);
    expect(brief).toContain("HOW THIS PERSON MAKES A POINT");
    expect(brief).toContain("States the conclusion first where a default writer builds up to it. (seen 7 times)");
    expect(brief).toContain("They say nothing about sentence length, punctuation or where sentences divide.");
    expect(thinkingBrief(formalWriter)).toBe("");
    expect(buildVoicePrompt(formalDraft, formalDraft, [], profile, speaker)).toContain(brief);
    expect(buildVoicePrompt(formalDraft, formalDraft, [], profile, formalWriter)).not.toContain("HOW THIS PERSON MAKES A POINT");
  });

  it("never shows the construction pass the thinking profile or any spoken text", () => {
    const transcript = "so the thing about the depot is it was shut and we went back and it was shut again you know ".repeat(40);
    const withSpeech: StyleFingerprint = { ...buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE, { id: "talk", register: "informal", kind: "spoken", text: transcript, createdAt: "2026-02-02" }]), thinkingProfile };
    const structural = buildStructuralPrompt(formalDraft, withSpeech, "formal");
    expect(structural).not.toContain("HOW THIS PERSON MAKES A POINT");
    for (const prompt of [structural, buildVoicePrompt(formalDraft, formalDraft, [], profile, withSpeech), buildVoicePrompt("Yesterday I felt tired and my day went slowly.", "Yesterday I felt tired and my day went slowly.", [], profile, withSpeech)]) expect(prompt).not.toContain("the thing about the depot");
    expect(withSpeech.statistics.rhythm).toEqual(formalWriter.statistics.rhythm);
  });

  it("with no written evidence in the register, skips the construction pass and changes expression only", async () => {
    const { ai, prompts } = fakeAi({ voice: (draft) => draft.replace("supports that recommendation", "backs that recommendation") });
    const result = await transformWithProfile(ai, formalDraft, profile, { ...informalWriter, thinkingProfile }, candidateFirst);
    expect(prompts().some((prompt) => prompt.startsWith("PASS 1"))).toBe(false);
    const voice = prompts().find((prompt) => prompt.startsWith("PASS 2"))!;
    expect(voice).toContain("SENTENCE BOUNDARIES ARE FIXED");
    expect(voice).toContain("HOW THIS PERSON MAKES A POINT");
    expect(voice).not.toContain("WRITER'S SENTENCE ARCHITECTURE");
    expect(result.transformed).toBe(formalDraft.replace("supports that recommendation", "backs that recommendation"));
    expect(result.diagnostics.evidence.rhythm).toEqual({ basis: "source_draft", register: "formal" });
    expect(result.diagnostics.evidence.thinkingObservations).toBe(3);
    // A candidate that splits a sentence anyway is refused.
    const split = fakeAi({ voice: (draft) => draft.replace(", and the evidence", ". The evidence") });
    const kept = await transformWithProfile(split.ai, formalDraft, profile, informalWriter, candidateFirst);
    expect(kept.transformed).toBe(formalDraft);
  });

  it("tells the style judge that speech habits show vocabulary and argument only", () => {
    const withBoth = buildStyleJudgePrompt(["An example of the writer's prose."], "First text.", "Second text.", thinkingProfile.observations);
    expect(withBoth).toContain("<examples>");
    expect(withBoth).toContain("<speech_habits>\n- opening: States the conclusion first where a default writer builds up to it. (seen 7 times)");
    expect(withBoth).toContain("They show nothing about sentence length, punctuation or sentence structure, so do not judge those against them.");
    const speechOnly = buildStyleJudgePrompt([], "First text.", "Second text.", thinkingProfile.observations);
    expect(speechOnly).not.toContain("<examples>");
    expect(speechOnly).toContain("Judge only emphasis, the order of claim and reason, connectives and word choice.");
    expect(buildStyleJudgePrompt(["An example."], "First text.", "Second text.")).not.toContain("speech_habits");
  });

  it("still runs the style judge for a writer known only from speech", async () => {
    const speechOnly: StyleFingerprint = { ...mixedWriter, representativeExcerpts: [], thinkingProfile };
    const { ai, prompts } = fakeAi({ structural: () => "In June, after the survey closes, the council will publish the results. It will then hold two open meetings in the town." });
    const result = await transformWithProfile(ai, "The council will publish the results in June, after the survey closes. It will then hold two open meetings in the town.", profile, speechOnly, candidateFirst);
    expect(prompts().some((prompt) => prompt.startsWith("STYLE JUDGE") && prompt.includes("<speech_habits>"))).toBe(true);
    expect(result.sections[0]!.styleJudge).toMatchObject({ winner: "candidate" });
  });
});

describe("one voice per document", () => {
  const pair = (first: string, second: string) => ({ joined: `${first}, and ${second}.`, split: `${first}. ${second.charAt(0).toUpperCase()}${second.slice(1)}.` });
  const middle = [
    pair("The first crew cleared the upper channel during the dry week at the start of the season", "a second crew cleared the lower channel a fortnight later when the water had dropped"),
    pair("The surveyors walked the whole length of the bank with the farmers who work beside it", "they marked every place where the edge had slipped since the last flood two years ago"),
    pair("The parish paid for the stone and the timber out of the fund it keeps for repairs", "the farmers gave their own labour for the six days that the work on the bank required"),
  ];
  const long = (topic: string) => Array.from({ length: 5 }, (_, index) => `The ${topic} report for year ${index + 1} sets out what was done along the river, who paid for each part of the work, and how long the repairs lasted before the next flood came through the valley.`).join(" ");
  const document = `Background\n\n${long("first")}\n\nThe work this year\n\n${middle.map((item) => item.joined).join(" ")}\n\nWhat the records show\n\n${long("second")}`;
  const chopped = middle.map((item) => item.split).join(" ");
  const sourceMiddle = middle.map((item) => item.joined).join(" ");
  const rejoined = `${middle[0]!.joined} ${middle[1]!.joined} ${middle[2]!.joined.replace("The parish paid for the stone and the timber out of the fund it keeps for repairs", "Out of the fund it keeps for repairs, the parish paid for the stone and the timber")}`;

  it("builds a prompt that only rejoins what was split", () => {
    const prompt = buildHarmonisePrompt(sourceMiddle, chopped, { median: 33, shortShare: 0 }, mixedWriter);
    expect(prompt.startsWith("ONE VOICE")).toBe(true);
    expect(prompt).toContain("a median of about 33 words");
    expect(prompt).toContain("Rejoin sentences that were split from one source sentence.");
    expect(prompt).toContain(`<current_passage>\n${chopped}\n</current_passage>`);
    expect(prompt).toContain("FORM (these hold for every sentence)");
  });

  it("gives a section that reads in a different rhythm one more pass, and uses it when it comes into line", async () => {
    const { ai, run } = fakeAi({ structural: (passage) => passage === sourceMiddle ? chopped : passage, harmonise: () => rejoined });
    const result = await transformWithProfile(ai, document, profile, mixedWriter, candidateFirst);
    expect(result.diagnostics.oneVoice).toMatchObject({ basis: "unchanged_sections", outliers: 1, harmonised: 1, returnedSource: 0 });
    expect(Math.abs(result.diagnostics.oneVoice.reference.median - measureDivision(chopped).median)).toBeGreaterThan(VOICE_MEDIAN_DISTANCE);
    expect(result.transformed).toContain(rejoined);
    expect(result.transformed).not.toContain(chopped);
    const section = result.sections[1]!;
    expect(section.voiceAlignment).toMatchObject({ action: "harmonised", before: { sentences: 6 }, after: { sentences: 3 } });
    expect(section.outcome).toBe("transformed");
    // The extra pass is checked like any other candidate: one generation call and one faithfulness call.
    expect(run.mock.calls.filter(([, options]) => promptOf(options).startsWith("ONE VOICE"))).toHaveLength(1);
    expect(run.mock.calls.filter(([, options]) => promptOf(options).startsWith("FAITHFULNESS CHECK"))).toHaveLength(2);
    expect(section.modelCalls).toBe(6);
  });

  it("returns the source for that section when the extra pass does not bring it into line", async () => {
    for (const harmonise of [() => chopped, () => ""]) {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { ai } = fakeAi({ structural: (passage) => passage === sourceMiddle ? chopped : passage, harmonise });
      const result = await transformWithProfile(ai, document, profile, mixedWriter, candidateFirst);
      expect(result.transformed).toBe(document);
      expect(result.diagnostics.oneVoice).toMatchObject({ outliers: 1, harmonised: 0, returnedSource: 1 });
      expect(result.sections[1]).toMatchObject({ outcome: "close_to_source", closeReason: "ONE_VOICE", voiceAlignment: { action: "returned_source", before: { sentences: 6 }, after: { sentences: 3 } } });
    }
  });

  it("leaves a document alone when its rewritten sections already read like the rest", async () => {
    const light = sourceMiddle.replace("The parish paid for the stone and the timber out of the fund it keeps for repairs", "Out of the fund it keeps for repairs, the parish paid for the stone and the timber");
    const { ai, run } = fakeAi({ structural: (passage) => passage === sourceMiddle ? light : passage });
    const result = await transformWithProfile(ai, document, profile, mixedWriter, candidateFirst);
    expect(result.diagnostics.oneVoice).toMatchObject({ outliers: 0, harmonised: 0, returnedSource: 0 });
    expect(result.sections.every((section) => section.voiceAlignment === undefined)).toBe(true);
    expect(run.mock.calls.some(([, options]) => promptOf(options).startsWith("ONE VOICE"))).toBe(false);
    expect(result.transformed).toContain(light);
  });

  it("does not blame a rewrite for a section that was already unlike the rest of the document", async () => {
    const list = "Clear the channel. Mark the slips. Count the stone. Pay the crew. Close the gate.";
    const listMoved = "Clear the channel. Mark the slips. Count the stone. Pay the crew. Then close the gate.".replace("Then close", "Close");
    const mixed = `Background\n\n${long("first")}\n\nSteps\n\n${list}\n\nWhat the records show\n\n${long("second")}`;
    const { ai } = fakeAi({ structural: (passage) => passage === list ? listMoved.replace("Pay the crew.", "Pay the whole crew.") : passage });
    const result = await transformWithProfile(ai, mixed, profile, mixedWriter, candidateFirst);
    expect(result.diagnostics.oneVoice.outliers).toBe(0);
  });
});

describe("the writer's formal prose is what a formal draft is measured against", () => {
  it("counts enough formal prose in the fixture to set a formal rhythm", () => {
    expect(FORMAL_PROSE.split(/\s+/).length).toBeGreaterThan(300);
    expect(formalWriter.statistics.evidenceWords!.writtenFormal).toBeGreaterThan(300);
    expect(mixedWriter.statistics.evidenceWords!.writtenFormal).toBeLessThan(300);
  });
});
