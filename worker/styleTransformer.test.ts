import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { BRIEFING_BENCHMARK, BRIEFING_BENCHMARK_RECORDED_OUTPUT, SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { architectureBrief, formRules, parseNumberedSentences, passageBrief, rhythmFor, voiceFor } from "./stylePrompts";
import { type CandidateScore, auditFindings, RANKING_WEIGHTS, buildStructuralPrompt, buildVoicePrompt, cleanModelText, detectSourceRegister, deterministicStyleScorer, measureMovement, parseCandidates, rankCandidates, selectFromPool, splitDraftIntoSections, transformationDepth, transformWithProfile, writerProfileToStyleContext, evidenceReport, MOSTLY_VERBATIM } from "./styleTransformer";

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;

const sessionsFrom = (samples: Array<{ taskType: WritingSession["taskType"]; text: string }>): WritingSession[] => samples.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessionsFrom(SYNTHETIC_CALIBRATION), { ...profile, id: "profile" });

const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";

interface FakeJudges { faithfulness?: (prompt: string) => string; style?: (prompt: string) => string }

/**
 * A model stand-in. Pass 2 echoes its draft. The faithfulness judge finds
 * nothing and the style judge prefers text A unless told otherwise. With
 * `first`, text A is always the rewrite.
 */
function fakeAi(structural: (passage: string) => string, judges: FakeJudges = {}) {
  const run = vi.fn(async (_model: string, options: unknown) => {
    const prompt = promptOf(options);
    if (prompt.startsWith("PASS 1")) return { response: structural(tagged(prompt, "passage")) };
    if (prompt.startsWith("PASS 2")) return { response: tagged(prompt, "current_draft") };
    if (prompt.startsWith("FAITHFULNESS CHECK")) return { response: judges.faithfulness?.(prompt) ?? '{"flags":[]}' };
    if (prompt.startsWith("STYLE JUDGE")) return { response: judges.style?.(prompt) ?? '{"closer":"A","confidence":0.8}' };
    return { response: "" };
  });
  return { ai: { run } as unknown as Ai, run };
}
const first = { random: () => 0 };
const callsFor = (run: ReturnType<typeof fakeAi>["run"], prefix: string) => run.mock.calls.filter(([, options]) => promptOf(options).startsWith(prefix)).length;

const recordedSections = () => {
  const source = splitDraftIntoSections(BRIEFING_BENCHMARK); const recorded = splitDraftIntoSections(BRIEFING_BENCHMARK_RECORDED_OUTPUT);
  return new Map(source.map((section, index) => [section.body, recorded[index]?.body ?? section.body]));
};
const replayBenchmark = () => { const sections = recordedSections(); return fakeAi((passage) => sections.get(passage) ?? passage); };

afterEach(() => { vi.restoreAllMocks(); });

describe("prompts and style context", () => {
  it("turns measurements into usable style direction without treating confidence as a gate", () => {
    const context = writerProfileToStyleContext(profile);
    expect(context).toContain("medium-length sentences");
    expect(context).toContain("compact paragraphs");
    expect(context).toContain("plainly (4)");
    expect(context).toContain("It moderates how strongly you borrow vocabulary.");
  });

  it("asks for construction before vocabulary, only where the writer builds differently", () => {
    const passage = splitDraftIntoSections(BRIEFING_BENCHMARK)[1]!.body;
    const prompt = buildStructuralPrompt(passage, fingerprint, "formal");
    expect(prompt.indexOf("Sentence boundaries")).toBeLessThan(prompt.indexOf("Clause position"));
    expect(prompt).toContain("Wording is handled in the next pass");
    expect(prompt).toContain("Change a sentence only where the writer's examples show a different way of building it.");
    expect(prompt).toContain("A sentence that already fits the writer stays exactly as it is.");
    expect(prompt).toContain("Being different from the source is not a goal");
    expect(prompt).toContain("WRITER'S SENTENCE ARCHITECTURE");
    expect(prompt).toMatch(/most sentences run \d+–\d+ words \(median \d+\)/);
    expect(prompt).toMatch(/word counts in order: \d+, \d+/);
    expect(prompt).toContain("CONTENT LEDGER");
    expect(prompt).toContain("FIIRO");
    expect(architectureBrief(rhythmFor(fingerprint), "formal")).not.toContain("first-person");
    expect(passageBrief(passage, rhythmFor(fingerprint), "formal")).toContain("longer than this writer's");
  });

  it("no longer tells the model to rebuild every sentence or to change voice", () => {
    const passage = splitDraftIntoSections(BRIEFING_BENCHMARK)[1]!.body;
    const prompts = [buildStructuralPrompt(passage, fingerprint, "formal"), buildVoicePrompt(passage, passage, [], profile, fingerprint)];
    for (const prompt of prompts) {
      expect(prompt).not.toMatch(/EVERY SENTENCE IS REBUILT|must be rebuilt|No such sentence may be carried over/i);
      expect(prompt).not.toMatch(/recast it in the other voice|active to passive or passive to active/i);
      expect(prompt).not.toMatch(/is a failed result|Re-divide at least half|break it/);
      expect(prompt).toContain("Never turn an active sentence into a passive one");
    }
  });

  it("tells the model the writer's measured voice, the passage's length and what must keep its form", () => {
    const voice = voiceFor(fingerprint)!;
    const labelled = "Weeks 1-2: Screen the short list of districts. A district goes forward only when it has a named lead.\n\nWeeks 3-8: Agree targets for loss, cost and upkeep with the team.";
    const rules = formRules(labelled, fingerprint);
    expect(rules).toContain(`This writer uses the passive in about ${Math.round(voice.passiveShare * 100)}% of sentences`);
    expect(rules).toContain("this passage uses it in 0%");
    expect(rules).toContain('2 paragraphs have the form "Label: text"');
    expect(rules).toContain("2 sentences are instructions in the imperative");
    expect(rules).toContain("The passage has 31 words. The output has between 29 and 33.");
    expect(rules).toContain("stay in the source's order");
    const plain = formRules("The board met in March. It approved the plan.", fingerprint);
    expect(plain).not.toContain("Labelled items");
    expect(plain).not.toContain("Instructions.");
  });

  it("keeps a formal source formal and separates stable style from incidental habits", () => {
    expect(detectSourceRegister(BRIEFING_BENCHMARK)).toBe("formal");
    const prompt = buildStructuralPrompt("The policy assessment therefore recommends targeted implementation. Evidence from the programme supports this recommendation.", fingerprint);
    expect(prompt).toContain("SOURCE REGISTER — FORMAL");
    expect(prompt).toContain("Incidental, never transfer it");
    expect(prompt).toContain("Stable, transfer it");
  });

  it("does not hand a conversational personal sample to a formal source", () => {
    const personal = SYNTHETIC_CALIBRATION.find((sample) => sample.taskType === "personal")!.text;
    const prompt = buildStructuralPrompt(splitDraftIntoSections(BRIEFING_BENCHMARK)[4]!.body, fingerprint, "formal");
    expect(prompt).not.toContain(personal.slice(0, 40));
    expect(prompt).not.toContain("I just wanted to watch it");
    expect(prompt).not.toContain("(personal writing)");
    expect(prompt).toContain("Cities should charge for parking at the kerb, even where it has always been free.");
  });

  it("withholds the source from the audit pass unless content has to be restored", () => {
    const source = "The demonstrator would take three validated technologies to market over 24 months.";
    const plain = buildVoicePrompt(source, "Over 24 months, the demonstrator would take three validated technologies to market.", ["1 sentence opens with the same words as a source sentence."], profile, fingerprint);
    expect(plain).not.toContain("<content_reference>");
    expect(plain).toContain("MEASURED FINDINGS");
    expect(plain).toContain("opens with the same words");
    const corrective = buildVoicePrompt(source, "The demonstrator will take three technologies to market.", [], profile, fingerprint, { corrective: true, includeSource: true, repairs: ["Restore “24” exactly as written in the source."] });
    expect(corrective).toContain("REPAIRS REQUIRED FIRST");
    expect(corrective).toContain("<content_reference>");
    expect(corrective).toContain("only to check a fact, a name or how strongly a claim is made");
  });

  it("parses numbered corrective output and tolerates the older JSON envelope", () => {
    expect([...parseNumberedSentences("1: First rebuilt.\n2) Second rebuilt.\nnoise\n9: out of range", 2)]).toEqual([[0, "First rebuilt."], [1, "Second rebuilt."]]);
    expect(parseCandidates('{"candidates":[{"id":"a","text":"One."},{"id":"b","text":"Two."}]}')).toEqual(["One.", "Two."]);
    expect(cleanModelText('{"candidates":[{"text":"Wrapped text."}]}')).toBe("Wrapped text.");
    expect(cleanModelText("<passage>\nPlain text.\n</passage>")).toBe("Plain text.");
  });
});

describe("style similarity", () => {
  it("scores a candidate against the writer's measured rhythm, so exemplars shape ranking", async () => {
    const clipped = "The budget is fixed. It covers tooling. Trials come next. Each phase is short. Costs stay low. Nothing else is funded.";
    const layered = "The budget, which was agreed after a long review of the available options, covers the tooling that manufacturers need before trials can begin, although the precise allocation between the phases has not yet been settled by the steering group. Each later phase, which depends on the results of the one before it, is funded only when the earlier work has been assessed and the findings have been shared with every partner involved in the programme.";
    const clippedWriter = buildStyleFingerprint(sessionsFrom([{ taskType: "explanation", text: "I keep notes short. Each one has a date. I file them by week. Old ones get archived. Nothing is deleted. It works for me. I check them on Friday. That is the whole system." }, { taskType: "argument", text: "Short meetings are better. People stay alert. Decisions come faster. Nobody drifts off. The agenda stays tight. Long ones waste time. I have seen both. The short ones win." }]), { ...profile, id: "clipped" });
    const layeredWriter = buildStyleFingerprint(sessionsFrom([{ taskType: "explanation", text: "When a household writes a budget down, which most never do because the task seems tedious, three things usually happen, although not always in the same order or with the same force. The fixed costs, which had been invisible because they left the account automatically, become visible for the first time, and the argument about priorities, which had been conducted in generalities, finally has something concrete to point at. Planning only makes sense after that month of noticing, since a plan built on guesses, however carefully it is laid out, will fail as soon as the first unexpected bill arrives." }, { taskType: "argument", text: "Cities should charge for parking at the kerb, even where it has always been free, because the space is costly to provide and the cost is at present carried by every resident, including those who do not own a car. When a price is set, even a low one, drivers stay for shorter periods and spaces turn over, which helps the shops that depend on passing trade, although critics say, with some justice, that charges fall hardest on poorer drivers who have no alternative to driving. That concern, which is real and which any serious scheme has to answer, can be met with resident permits and discounts that protect those who depend on a car, without giving up the principle that a scarce public space should carry a price. Free parking, which looks like a gift to everyone, hides a cost that falls on people who never use it, and pricing it brings that cost into the open, where it can be debated and adjusted as conditions change." }]), { ...profile, id: "layered" });
    expect(await deterministicStyleScorer.score(clipped, clippedWriter, "neutral")).toBeGreaterThan(await deterministicStyleScorer.score(layered, clippedWriter, "neutral"));
    expect(await deterministicStyleScorer.score(layered, layeredWriter, "neutral")).toBeGreaterThan(await deterministicStyleScorer.score(clipped, layeredWriter, "neutral"));
    // The same passage is briefed differently for the two writers.
    expect(buildStructuralPrompt(layered, clippedWriter)).toContain("longer than this writer's");
    expect(buildStructuralPrompt(clipped, layeredWriter)).toContain("shorter than this writer's");
  });

  it("reports whether a candidate moved toward the writer relative to the untouched source", async () => {
    const source = splitDraftIntoSections(BRIEFING_BENCHMARK)[1]!.body;
    const [copy, recast] = await rankCandidates(source, [source, recordedSections().get(source)!], fingerprint, deterministicStyleScorer, "formal");
    expect(copy!.diagnostics.styleGain).toBe(0);
    expect(recast!.diagnostics.styleGain).toBeGreaterThan(0);
  });
});

describe("candidate ranking and selection", () => {
  it("rejects broken facts and scores a source copy as safe with no movement", async () => {
    const source = "Revenue rose 12% in 2025.";
    const [wrong, copy, moved] = await rankCandidates(source, ["Revenue rose 8% in 2025.", source, "In 2025, revenue rose by 12%."], undefined);
    expect(wrong?.valid).toBe(false);
    // A copy passes every gate. The pipeline, not the ranking, treats it as "close to source".
    expect(copy).toMatchObject({ valid: true, eligible: true, meaning: 100, fluency: 100, movement: 0 });
    expect(copy!.diagnostics.tooLightReasons.length).toBeGreaterThan(0);
    expect(moved).toMatchObject({ valid: true, eligible: true });
    expect(transformationDepth(source, source).tooLight).toBe(true);
  });

  it("reports semantic marker changes without rejecting a fact-safe rewrite", async () => {
    const [score] = await rankCandidates("Revenue may rise 12% in 2025.", ["In 2025, revenue could increase by 12%."], undefined);
    expect(score?.valid).toBe(true);
    expect(score?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("certainty"), expect.stringContaining("direction")]));
    expect(score!.meaning).toBeLessThan(100);
  });

  it("blocks first-person stance, changed certainty and conversational filler in a formal source", async () => {
    const formal = "The policy assessment therefore recommends targeted implementation. Evidence from the programme supports this recommendation.";
    const [firstPerson] = await rankCandidates(formal, ["I think the policy assessment recommends targeted implementation. My experience says the programme evidence supports it."], undefined);
    expect(firstPerson?.valid).toBe(false);
    expect(firstPerson?.diagnostics.registerViolations).toBe(1);
    expect(firstPerson?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("first-person")]));

    const [weakened, strengthened] = await rankCandidates("Digital sensing should be used only if evidence supports it.", ["Digital sensing might be used only if evidence supports it.", "Digital sensing must be used only if evidence supports it."], undefined);
    expect(weakened?.valid).toBe(false);
    expect(strengthened?.valid).toBe(false);
    expect(weakened?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("epistemic stance")]));

    const [fluent, clumsy] = await rankCandidates("Teams coordinate systems.", ["Teams coordinate systems.", "Teams coordinate systems and partners and vendors and policymakers havent aligned, you know."], undefined);
    expect(clumsy!.fluency).toBeLessThan(fluent!.fluency);
    expect(clumsy!.fluency).toBeLessThan(75);
    expect(clumsy?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("apostrophe"), expect.stringContaining("conjunctions"), expect.stringContaining("filler")]));
  });

  it("gives movement no ranking credit, so a rewrite is never preferred for changing more", async () => {
    expect(Object.keys(RANKING_WEIGHTS).sort()).toEqual(["fluency", "meaning", "style"]);
    expect(RANKING_WEIGHTS.style + RANKING_WEIGHTS.meaning + RANKING_WEIGHTS.fluency).toBeCloseTo(1);
    const source = "The board approved the plan in March, although two members asked for a longer review. Funding would follow in the next quarter if the audit is clean.";
    const light = "In March the board approved the plan, although two members asked for a longer review. Funding would follow in the next quarter if the audit is clean.";
    const heavy = "Although two members asked for a longer review, the board approved the plan in March. If the audit is clean, funding would follow in the next quarter.";
    const [a, b] = await rankCandidates(source, [light, heavy], fingerprint, deterministicStyleScorer, "formal");
    expect(b!.movement).toBeGreaterThan(a!.movement);
    for (const score of [a!, b!]) expect(score.total).toBeCloseTo(RANKING_WEIGHTS.style * score.style + RANKING_WEIGHTS.meaning * score.meaning + RANKING_WEIGHTS.fluency * score.fluency, 2);
  });

  const entry = (attempt: string, overrides: Partial<CandidateScore> & { movementScore?: number }) => ({ attempt, score: { candidate: attempt, meaning: 100, style: 70, fluency: 100, movement: 40, total: 80, valid: true, eligible: true, warnings: [], corrections: [], ...overrides, diagnostics: { movementScore: overrides.movementScore ?? .4 } as CandidateScore["diagnostics"] } });

  it("compares every attempt on total, with no attempt given priority", () => {
    expect(selectFromPool([entry("structural", { total: 82 }), entry("voice", { total: 78 }), entry("voice-repaired", { total: 74.7 })])).toMatchObject({ selected: { attempt: "structural" } });
    expect(selectFromPool([entry("structural", { total: 77.95 }), entry("voice", { total: 84 })]).selected?.attempt).toBe("voice");
  });

  it("never selects an unsafe or ineligible candidate over an eligible one, whatever its total or movement", () => {
    const pool = [entry("structural", { total: 95, eligible: false, movementScore: .05 }), entry("voice", { total: -1, valid: false, eligible: false, movementScore: .7 }), entry("voice-repaired", { total: 71 })];
    expect(selectFromPool(pool).selected?.attempt).toBe("voice-repaired");
  });

  it("selects nothing when no candidate passes the gates, so the section keeps its source", () => {
    const pool = [entry("structural", { eligible: false, total: 79, movementScore: .22 }), entry("voice", { eligible: false, valid: false, total: -1, movementScore: .6 })];
    expect(selectFromPool(pool).selected).toBeUndefined();
    expect(selectFromPool([]).selected).toBeUndefined();
  });
});

describe("section pipeline", () => {
  const section = "The demonstrator would take three validated technologies from prototype to certified product over 24 months. Exchange rate volatility is a third risk, because imported components are priced in US dollars.";
  const rebuilt = ["Over 24 months, the demonstrator would take three validated technologies from prototype to certified product.", "Because imported components are priced in US dollars, exchange rate volatility is a third risk."];

  it("checks the chosen rewrite for faithfulness and likeness before returning it", async () => {
    const { ai, run } = fakeAi(() => rebuilt.join(" "));
    const result = await transformWithProfile(ai, section, profile, fingerprint, first);
    const diagnostics = result.diagnostics.sections[0]!;
    expect(result.transformed).toBe(rebuilt.join(" "));
    expect(diagnostics.attempts.map((attempt) => attempt.attempt)).toEqual(["structural", "voice"]);
    expect(diagnostics).toMatchObject({ outcome: "transformed", selectedAttempt: "structural", modelCalls: 4 });
    expect(result.sections[0]).toMatchObject({ faithfulness: { status: "checked", flagged: 0, revertedSentences: 0 }, styleJudge: { winner: "candidate", confidence: .8 }, wordCount: 30, outputWordCount: 30 });
    // Two generation passes, then one faithfulness call and one style call: never more than two extra calls.
    expect([callsFor(run, "PASS 1"), callsFor(run, "PASS 2"), callsFor(run, "FAITHFULNESS CHECK"), callsFor(run, "STYLE JUDGE")]).toEqual([1, 1, 1, 1]);
  });

  it("repairs an unsafe recast by reverting only the offending sentence, without another model call", async () => {
    const third = "Budget lines for tooling should be held in a hard currency account, and procurement should be scheduled early in each phase.";
    const thirdRebuilt = "Procurement should be scheduled early in each phase, and budget lines for tooling should be held in a hard currency account.";
    const unsafe = `${rebuilt[0]!.replace("would take", "will take")} ${rebuilt[1]} ${thirdRebuilt}`;
    const { ai, run } = fakeAi(() => unsafe);
    const result = await transformWithProfile(ai, `${section} ${third}`, profile, fingerprint, first);
    const diagnostics = result.diagnostics.sections[0]!;
    expect(diagnostics.attempts.map((attempt) => attempt.attempt)).toEqual(["structural", "structural-repaired", "voice"]);
    expect(diagnostics.attempts[0]!.candidates[0]).toMatchObject({ valid: false, total: -1 });
    expect(diagnostics.selectedAttempt).toBe("structural-repaired");
    expect(result.transformed).toBe(`The demonstrator would take three validated technologies from prototype to certified product over 24 months. ${rebuilt[1]} ${thirdRebuilt}`);
    expect(callsFor(run, "PASS")).toBe(2);
  });

  it("reverts the sentences the faithfulness judge flags and keeps the rest", async () => {
    const { ai } = fakeAi(() => rebuilt.join(" "), { faithfulness: () => '{"flags":[{"output":2,"source":2,"kind":"cause_condition_qualifier"}]}' });
    const result = await transformWithProfile(ai, section, profile, fingerprint, first);
    expect(result.transformed).toBe(`${rebuilt[0]} Exchange rate volatility is a third risk, because imported components are priced in US dollars.`);
    expect(result.sections[0]).toMatchObject({ outcome: "transformed", faithfulness: { status: "checked", flagged: 1, revertedSentences: 1, kinds: ["cause_condition_qualifier"] } });
    expect(result.diagnostics.sections[0]!.selectedAttempt).toBe("faithfulness-repaired");
  });

  it("returns the source, marked close to source, when every changed sentence is flagged", async () => {
    const { ai, run } = fakeAi(() => rebuilt.join(" "), { faithfulness: () => '{"flags":[{"output":1,"kind":"agent"},{"output":2,"kind":"new_assertion"}]}' });
    const result = await transformWithProfile(ai, section, profile, fingerprint, first);
    expect(result.transformed).toBe(section);
    expect(result.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "FAITHFULNESS_REVERTED", faithfulness: { flagged: 2, revertedSentences: 2 } });
    expect(callsFor(run, "STYLE JUDGE")).toBe(0);
  });

  it("keeps the deterministic gates and marks the section unchecked when the judge fails or cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const reply of ["I could not find any problems with this rewrite.", "", '{"flags": "none"}']) {
      const { ai } = fakeAi(() => rebuilt.join(" "), { faithfulness: () => reply });
      const result = await transformWithProfile(ai, section, profile, fingerprint, first);
      expect(result.transformed).toBe(rebuilt.join(" "));
      expect(result.sections[0]).toMatchObject({ outcome: "transformed", faithfulness: { status: "unchecked", flagged: 0 } });
      expect(result.scores[0]!.valid).toBe(true);
    }
  });

  it("returns the source when the style judge clearly finds it closer to the writer", async () => {
    // With `first`, text A is the rewrite, so "B" is a vote for the source.
    const clear = await transformWithProfile(fakeAi(() => rebuilt.join(" "), { style: () => '{"closer":"B","confidence":0.9}' }).ai, section, profile, fingerprint, first);
    expect(clear.transformed).toBe(section);
    expect(clear.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "STYLE_JUDGE", styleJudge: { winner: "source", confidence: .9 } });
    expect(clear.closeToSource).toBe(true);
    const unsure = await transformWithProfile(fakeAi(() => rebuilt.join(" "), { style: () => '{"closer":"B","confidence":0.55}' }).ai, section, profile, fingerprint, first);
    expect(unsure.transformed).toBe(rebuilt.join(" "));
    expect(unsure.sections[0]).toMatchObject({ outcome: "transformed", styleJudge: { winner: "source", confidence: .55 } });
  });

  it("shows the style judge the two texts unlabelled and in random order", async () => {
    const seen: string[] = [];
    const judge = (prompt: string) => { seen.push(prompt); return '{"closer":"A","confidence":0.8}'; };
    const asA = await transformWithProfile(fakeAi(() => rebuilt.join(" "), { style: judge }).ai, section, profile, fingerprint, { random: () => .1 });
    const asB = await transformWithProfile(fakeAi(() => rebuilt.join(" "), { style: judge }).ai, section, profile, fingerprint, { random: () => .9 });
    expect(tagged(seen[0]!, "text_a")).toBe(rebuilt.join(" "));
    expect(tagged(seen[1]!, "text_a")).toBe(section);
    expect(asA.sections[0]!.styleJudge!.winner).toBe("candidate");
    expect(asB.sections[0]!.styleJudge!.winner).toBe("source");
    for (const prompt of seen) expect(prompt).not.toMatch(/rewrite|original|source|candidate/i);
  });

  // A production run labelled five nearly verbatim sections "transformed".
  it("labels a section close to source when the style judge finds a tie, and still returns the rewrite", async () => {
    const { ai } = fakeAi(() => rebuilt.join(" "), { style: () => '{"closer":"tie","confidence":0.5}' });
    const result = await transformWithProfile(ai, section, profile, fingerprint, first);
    expect(result.transformed).toBe(rebuilt.join(" "));
    expect(result.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "STYLE_TIE", styleJudge: { winner: "tie" } });
    expect(result.sections[0]!.scores).toBeDefined();
    expect(result.closeToSource).toBe(true);
  });

  it("labels a section close to source when more than 70% of its sentences come back word for word", async () => {
    const four = ["The board met in March and approved the plan.", "Two members asked for a longer review of the costs.", "The audit begins in April and runs for six weeks.", "Funding would follow in the next quarter if the audit is clean."];
    const moved = "If the audit is clean, funding would follow in the next quarter.";
    const nearCopy = await transformWithProfile(fakeAi(() => [...four.slice(0, 3), moved].join(" ")).ai, four.join(" "), profile, fingerprint, first);
    // Three of four sentences are untouched: 0.75 is above the threshold.
    expect(MOSTLY_VERBATIM).toBe(.7);
    expect(nearCopy.transformed).toBe([...four.slice(0, 3), moved].join(" "));
    expect(nearCopy.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "MOSTLY_VERBATIM", styleJudge: { winner: "candidate" } });
    // Two of four untouched is a rewrite.
    const half = [four[0]!, "Of the costs, two members asked for a longer review.", four[2]!, moved].join(" ");
    const rewritten = await transformWithProfile(fakeAi(() => half).ai, four.join(" "), profile, fingerprint, first);
    expect(rewritten.sections[0]).toMatchObject({ outcome: "transformed" });
    expect(rewritten.sections[0]!.closeReason).toBeUndefined();
  });

  it("reports the evidence as counts by kind and register, and the rhythm that governed, without any text", async () => {
    const result = await transformWithProfile(fakeAi(() => rebuilt.join(" ")).ai, section, profile, fingerprint, first);
    const evidence = result.diagnostics.evidence;
    const pool = fingerprint.representativeExcerpts; const words = (text: string) => text.trim().split(/\s+/).length;
    expect(evidence.available).toEqual({ words: pool.reduce((sum, excerpt) => sum + words(excerpt.text), 0), excerpts: pool.length, sources: new Set(pool.map((excerpt) => excerpt.sessionId)).size, formalWords: pool.filter((excerpt) => excerpt.taskType !== "personal").reduce((sum, excerpt) => sum + words(excerpt.text), 0), informalWords: pool.filter((excerpt) => excerpt.taskType === "personal").reduce((sum, excerpt) => sum + words(excerpt.text), 0) });
    expect(evidence.sent.words).toBeGreaterThan(0);
    expect(evidence.sent.words).toBeLessThanOrEqual(Math.min(600, evidence.available.words));
    expect(evidence.sent.words).toBe(evidence.sent.formalWords + evidence.sent.informalWords);
    // Words by kind are of running prose after filtering. This writer has no spoken or edited evidence.
    expect(evidence.words).toEqual({ written: { formal: fingerprint.statistics.evidenceWords!.writtenFormal, informal: fingerprint.statistics.evidenceWords!.writtenInformal }, edited: { formal: 0, informal: 0 }, spoken: 0 });
    expect(evidence.words.written.formal + evidence.words.written.informal).toBeGreaterThan(300);
    expect(evidence.thinkingObservations).toBe(0);
    // The short passage has no clear register, so all the written prose together sets the rhythm.
    expect(evidence.rhythm).toEqual({ basis: "combined", sentenceCount: fingerprint.statistics.rhythm!.sentenceCount, quantiles: fingerprint.statistics.rhythm!.lengthQuantiles, shortSentenceShare: fingerprint.statistics.rhythm!.shortSentenceShare });
    expect(JSON.stringify(evidence)).not.toMatch(/[a-z]{4,} [a-z]{4,} [a-z]{4,}/);
    expect(evidenceReport(undefined, [section])).toEqual({ available: { words: 0, excerpts: 0, sources: 0, formalWords: 0, informalWords: 0 }, sent: { words: 0, excerpts: 0, formalWords: 0, informalWords: 0 }, words: { written: { formal: 0, informal: 0 }, edited: { formal: 0, informal: 0 }, spoken: 0 }, thinkingObservations: 0, thinkingProfile: "none", checklist: { state: "missing", entries: 0, fields: [], fromSpeech: 0 }, pairs: { available: { total: 0, formal: 0, informal: 0, spoken: 0, natural: 0 }, sent: { pairs: 0, formal: 0, informal: 0, sectionsWithPairs: 0 } }, rhythm: { basis: "source_draft" } });
  });

  // Until December 2026 a rewrite that stayed at the source threw
  // TRANSFORMATION_TOO_LIGHT. It is now a result: the writer would not change it.
  it("returns a verbatim candidate as close to source, without judge calls, and logs no draft text", async () => {
    const logs = [vi.spyOn(console, "warn").mockImplementation(() => undefined), vi.spyOn(console, "error").mockImplementation(() => undefined), vi.spyOn(console, "log").mockImplementation(() => undefined)];
    const { ai, run } = fakeAi((passage) => passage);
    const result = await transformWithProfile(ai, section, profile, fingerprint, first);
    expect(result.transformed).toBe(section);
    expect(result.closeToSource).toBe(true);
    expect(result.sections[0]).toMatchObject({ outcome: "close_to_source", closeReason: "VERBATIM", modelCalls: 2 });
    expect(run).toHaveBeenCalledTimes(2);
    const logged = logs.flatMap((log) => log.mock.calls.map((call) => String(call[0]))).join("\n");
    expect(logged).not.toContain("demonstrator");
    expect(logged).not.toContain("US dollars");
  });

  it("audits a draft against the writer's habits, not against its distance from the source", () => {
    expect(auditFindings(section, section, fingerprint).join(" ")).not.toMatch(/word for word|same words/);
    const passive = "Three validated technologies would be taken by the demonstrator from prototype to certified product over 24 months. Exchange rate volatility is a third risk, because imported components are priced in US dollars.";
    expect(auditFindings(section, passive, fingerprint).join(" ")).toContain("1 sentence was turned into the passive");
    const padded = `${section} This matters a great deal for the whole of the programme and for everyone involved in it.`;
    expect(auditFindings(section, padded, fingerprint).join(" ")).toMatch(/has \d+ words against the original 30/);
  });
});

describe("long structured documents", () => {
  it("splits at natural headings, keeps numbered headings and preserves the reference list to the end", () => {
    const sections = splitDraftIntoSections(BRIEFING_BENCHMARK);
    expect(sections.map((item) => item.heading)).toEqual(["Briefing note: UK–Nigeria science and technology partnership opportunities under STA-S", "1. Opportunity areas", "2. Why this fits STA-S", "3. Partners and why", "4. Demonstrator", "5. Risks and mitigation", "6. Early indicators of success", "References"]);
    expect(sections.at(-1)).toMatchObject({ preserve: true });
    expect(sections.at(-1)!.body).toContain("https://www.gov.uk/government/publications/sta-s-programme-guidance");
    expect(sections.slice(1, 7).every((item) => !item.preserve && item.body.split(/\s+/).length <= 250)).toBe(true);
    // A numbered recommendation that is a full sentence is prose, not a heading.
    expect(splitDraftIntoSections("1. Scope\n\n1. Establish a joint steering group by March 2026 and publish its terms of reference.")).toHaveLength(1);
  });

  it("transforms the benchmark section by section and keeps its protected substance", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { ai, run } = replayBenchmark();
    const result = await transformWithProfile(ai, BRIEFING_BENCHMARK, profile, fingerprint, first);
    const output = result.transformed;

    // Sections and headings survive, in order.
    const headings = splitDraftIntoSections(BRIEFING_BENCHMARK).map((item) => item.heading);
    expect(splitDraftIntoSections(output).map((item) => item.heading)).toEqual(headings);
    // The reference list is untouched.
    const references = BRIEFING_BENCHMARK.slice(BRIEFING_BENCHMARK.indexOf("References"));
    expect(output.endsWith(references)).toBe(true);
    // Numbers, currency, percentages and dates.
    for (const fact of ["US$5 million", "45%", "30%", "25%", "40%", "24 months", "January 2026", "March 2024", "2019", "2023", "month 10", "month 18", "first 12 months", "nine months", "three years"]) expect(output, fact).toContain(fact);
    // Names, institutions and programmes.
    for (const name of ["Federal Institute of Industrial Research Oshodi (FIIRO)", "Nigerian Stored Products Research Institute (NSPRI)", "Science and Technology Accelerator for Sustainability (STA-S)", "Manufacturers Association of Nigeria (MAN)", "Federal Ministry of Innovation, Science and Technology (FMIST)", "Standards Organisation of Nigeria (SON)", "Innovate UK", "Natural Resources Institute", "University of Greenwich", "Lagos, Kano and Aba", "Ghana and Kenya", "National Agricultural Technology Review"]) expect(output, name).toContain(name);
    // Recommendations keep their strength: nothing dropped, nothing escalated.
    const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
    expect(count(output, /\bshould\b/g)).toBeGreaterThanOrEqual(count(BRIEFING_BENCHMARK, /\bshould\b/g));
    expect(count(output, /\bmust\b/g)).toBe(count(BRIEFING_BENCHMARK, /\bmust\b/g));
    expect(count(output, /\bwill\b/g)).toBe(count(BRIEFING_BENCHMARK, /\bwill\b/g));
    expect(output).toContain("only if at least one manufacturer commits");
    expect(output).toMatch(/single demonstrator is recommended/);
    expect(output).not.toMatch(/\b(?:I|we|my|our)\b/);
    expect(result.scores.every((score) => score.valid)).toBe(true);
    expect(result.diagnostics.globalValidation).toMatchObject({ protectedFactFailures: 0, hardFailures: 0 });

    // Movement is reported as a diagnostic. The recorded output was written
    // when difference from the source was the goal, and most of it is passive
    // inversion, which the form gates now send back to the source wording.
    const movement = result.diagnostics.movement;
    expect(movement.movementScore).toBeGreaterThanOrEqual(0);
    expect(movement.movementScore).toBeLessThanOrEqual(1);
    expect(measureMovement(BRIEFING_BENCHMARK, BRIEFING_BENCHMARK).movementScore).toBe(0);
    // Voice and length stay with the source and the writer.
    const passive = result.diagnostics.passive;
    expect(passive.output).toBeLessThanOrEqual(Math.max(passive.source, passive.writer ?? 0) + .1);
    for (const section of result.sections) expect(Math.abs(section.outputWordCount - section.wordCount)).toBeLessThanOrEqual(Math.max(4, Math.round(section.wordCount * .12)));

    // One bounded pass structure: never three whole-document rewrites in one call.
    expect(result.diagnostics.modelCalls).toBe(run.mock.calls.length);
    expect(run.mock.calls.length).toBeLessThanOrEqual(6 * 4);
    for (const [, options] of run.mock.calls) expect(promptOf(options).split(/\s+/).length).toBeLessThan(2500);
    expect(log).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps raw draft, exemplar and output text out of the telemetry payload", async () => {
    const { ai } = replayBenchmark();
    const result = await transformWithProfile(ai, BRIEFING_BENCHMARK, profile, fingerprint);
    const telemetry = JSON.stringify({ message: "transformation diagnostics", userId: "user", ...result.diagnostics });
    const fourWordRuns = (text: string) => { const words = text.split(/\s+/).filter(Boolean); return words.slice(0, -3).map((_, index) => words.slice(index, index + 4).join(" ")); };
    const privateRuns = [BRIEFING_BENCHMARK, result.transformed, ...SYNTHETIC_CALIBRATION.map((sample) => sample.text)].flatMap(fourWordRuns);
    expect(privateRuns.filter((run) => telemetry.includes(run))).toEqual([]);
    for (const word of ["FIIRO", "NSPRI", "Nigeria", "demonstrator", "parking", "budget"]) expect(telemetry).not.toContain(word);
    // What telemetry does carry: counts, scores and reasons.
    expect(telemetry).toContain("movementScore");
    expect(telemetry).toContain("selectedAttempt");
    expect(telemetry).toContain("modelCalls");
  });
});
