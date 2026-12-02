import { afterEach, describe, expect, it, vi } from "vitest";
import type { StyleFingerprint, WriterProfile, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint } from "../src/profile/styleFingerprint";
import { AI_FAILURE_MESSAGES, classifyAiError, dominantFailure } from "./aiErrors";
import { SYNTHETIC_CALIBRATION } from "./fixtures/briefingBenchmark";
import { MEMO_BLANK_LINES } from "./fixtures/memoBenchmark";
import { FORMAL_SAMPLE } from "./fixtures/writerSamples";
import { evidenceReport, transformWithProfile } from "./styleTransformer";
import { currentThinkingProfile } from "./thinkingProfile";

/**
 * Incident, 1 to 2 December 2026: the account's daily AI allowance ran out.
 * Workers AI answered every call with error 4006. The engine swallowed the
 * error and reported MODEL_RESPONSE_EMPTY, which pointed away from the cause.
 */

const profile = {
  version: 2, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 500, sampleEvents: 900,
  interaction: { medianInputIntervalMs: 100, inputIntervalDistribution: [], medianBurstLength: 5, burstLengthDistribution: [], medianPauseMs: 200, pauseDistribution: [], deletionRate: .1, replacementRate: .1, cursorReturnRate: .1, selectionRate: .1, undoRate: .1 },
  linguistic: { meanSentenceWords: 12.5, sentenceLengthDistribution: [1, 2, 3, 4, 5], meanParagraphWords: 54, paragraphLengthDistribution: [1, 2, 3, 4, 5], punctuationFrequency: { ",": 8 }, commonWords: [{ value: "plainly", frequency: 4 }], commonPhrases: [{ value: "in practice", frequency: 3 }] },
  composition: { sentenceRevisionRate: .2, paragraphRevisionRate: .1, expansionRate: .3, compressionRate: .15, phraseReplacementRate: .05 },
  confidence: { overall: 37, interaction: 40, linguistic: 37, composition: 34, explanation: "Measured" },
} satisfies WriterProfile;
const sessions: WritingSession[] = SYNTHETIC_CALIBRATION.map((sample, index) => ({ id: `session-${index}`, promptId: `prompt-${index}`, prompt: "Prompt", taskType: sample.taskType, startedAt: "2026-01-01", completedAt: `2026-01-0${index + 1}`, startingDocument: "", finalDocument: sample.text, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true }));
const transcript = "so the main thing is the branch is not failing it is doing a different job and we counted heads three times ".repeat(20);
const spokenSample = { id: "talk", register: "informal" as const, kind: "spoken" as const, text: transcript, createdAt: "2026-02-02" };
const fingerprint: StyleFingerprint = buildStyleFingerprint(sessions, { ...profile, id: "profile" }, undefined, [FORMAL_SAMPLE, spokenSample]);

const QUOTA = "4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage.";
const aiError = (message: string) => Object.assign(new Error(message), { name: "AiError" });
const throwing = (message: string) => { const run = vi.fn(async () => { throw aiError(message); }); return { ai: { run } as unknown as Ai, run }; };
const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;
const tagged = (prompt: string, tag: string) => prompt.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`))?.[1] ?? "";
const rotate = (passage: string) => passage.split("\n\n").map((paragraph) => { const parts = paragraph.split(/(?<=[.!?])\s+/); return parts.length > 1 ? [...parts.slice(1), parts[0]!].join(" ") : paragraph; }).join("\n\n");
const answer = (prompt: string) => prompt.startsWith("PASS 1") ? rotate(tagged(prompt, "passage")) : prompt.startsWith("PASS 2") ? tagged(prompt, "current_draft") : prompt.startsWith("FAITHFULNESS CHECK") ? '{"flags":[]}' : '{"closer":"A","confidence":0.8}';

afterEach(() => { vi.restoreAllMocks(); });

describe("classifying a Workers AI error", () => {
  it("reads the provider's status and tells quota, a missing model and a failed request apart", () => {
    expect(classifyAiError(aiError(QUOTA))).toMatchObject({ code: "AI_QUOTA_EXHAUSTED", status: 4006 });
    expect(classifyAiError(aiError("5028: @cf/example/model-1 was deprecated on 2026-11-20. See the model catalog for alternatives."))).toMatchObject({ code: "AI_MODEL_UNAVAILABLE", status: 5028 });
    expect(classifyAiError(aiError("5007: No such model @cf/example/missing or task"))).toMatchObject({ code: "AI_MODEL_UNAVAILABLE", status: 5007 });
    expect(classifyAiError(aiError("3040: Capacity temporarily exceeded, please try again."))).toMatchObject({ code: "AI_REQUEST_FAILED", status: 3040 });
    expect(classifyAiError(aiError("Network connection lost."))).toEqual({ code: "AI_REQUEST_FAILED", status: undefined, detail: "Network connection lost." });
    expect(classifyAiError(new Error("MODEL_CALL_TIMEOUT")).code).toBe("MODEL_CALL_TIMEOUT");
    expect(classifyAiError(new Error("MODEL_RESPONSE_EMPTY")).code).toBe("MODEL_RESPONSE_EMPTY");
    expect(classifyAiError("x".repeat(900)).detail.length).toBeLessThanOrEqual(240);
  });

  it("names one cause for a run in which nothing came back", () => {
    expect(dominantFailure({ AI_QUOTA_EXHAUSTED: 1, AI_REQUEST_FAILED: 4 })).toBe("AI_QUOTA_EXHAUSTED");
    expect(dominantFailure({ AI_MODEL_UNAVAILABLE: 2, MODEL_CALL_TIMEOUT: 1 })).toBe("AI_MODEL_UNAVAILABLE");
    expect(dominantFailure({ MODEL_CALL_TIMEOUT: 3 })).toBe("AI_REQUEST_FAILED");
    expect(dominantFailure({ MODEL_RESPONSE_EMPTY: 6 })).toBe("MODEL_RESPONSE_EMPTY");
    expect(dominantFailure({})).toBe("MODEL_RESPONSE_EMPTY");
    for (const message of Object.values(AI_FAILURE_MESSAGES)) { expect(message).toContain("Your draft is unchanged."); expect(message).not.toMatch(/[—–;]/); }
  });
});

describe("a transform when Workers AI fails", () => {
  it("reports an exhausted allowance as AI_QUOTA_EXHAUSTED, never as an empty response", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { ai, run } = throwing(QUOTA);
    await expect(transformWithProfile(ai, MEMO_BLANK_LINES, profile, fingerprint)).rejects.toThrow("AI_QUOTA_EXHAUSTED");
    // The first refusal ends the run. The other sections do not each try in turn.
    expect(run.mock.calls.length).toBeLessThanOrEqual(6);
    const logged = errors.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
    expect(logged[0]).toMatchObject({ message: "Workers AI call failed", purpose: "generation", code: "AI_QUOTA_EXHAUSTED", status: 4006 });
    expect(String(logged[0]!.detail)).toContain("daily free allocation");
    for (const word of ["Tavira", "leak", "library", "depot"]) expect(JSON.stringify(logged)).not.toContain(word);
  });

  it("reports a withdrawn model and a failed request under their own codes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(transformWithProfile(throwing("5028: @cf/example/model-1 was deprecated on 2026-11-20.").ai, MEMO_BLANK_LINES, profile, fingerprint)).rejects.toThrow("AI_MODEL_UNAVAILABLE");
    await expect(transformWithProfile(throwing("3040: Capacity temporarily exceeded, please try again.").ai, MEMO_BLANK_LINES, profile, fingerprint)).rejects.toThrow("AI_REQUEST_FAILED");
  });

  it("keeps MODEL_RESPONSE_EMPTY for calls that succeed and return no text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const run = vi.fn(async () => ({ response: "   " }));
    await expect(transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint)).rejects.toThrow("MODEL_RESPONSE_EMPTY");
  });

  it("returns what it has when the allowance runs out part way, and says so in metadata", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let calls = 0;
    const run = vi.fn(async (_model: string, options: unknown) => { calls += 1; if (calls > 10) throw aiError(QUOTA); return { response: answer(promptOf(options)) }; });
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, { random: () => 0 });
    expect(result.diagnostics.aiFailures.AI_QUOTA_EXHAUSTED).toBeGreaterThanOrEqual(1);
    expect(result.transformed).not.toBe(MEMO_BLANK_LINES);
    expect(result.sections.some((section) => section.keptReason === "NO_MODEL_OUTPUT" || section.faithfulness?.status === "unchecked" || section.styleJudge?.winner === "unavailable")).toBe(true);
  });
});

describe("a missing thinking profile never blocks a transform", () => {
  it("keeps no profile when the call that builds it fails, and logs the provider's status without the transcript", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const built = await currentThinkingProfile(throwing(QUOTA).ai, [spokenSample], undefined, "2026-12-02T00:00:00.000Z");
    expect(built).toEqual({ profile: undefined, refreshed: false });
    const logged = JSON.parse(String(errors.mock.calls[0]![0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ purpose: "thinking_profile", code: "AI_QUOTA_EXHAUSTED", status: 4006 });
    expect(JSON.stringify(logged)).not.toContain("counted heads");
  });

  it("runs the transform on the fingerprint without it and marks the profile as missing", async () => {
    expect(fingerprint.thinkingProfile).toBeUndefined();
    expect(fingerprint.statistics.evidenceWords!.spoken).toBeGreaterThan(300);
    const run = vi.fn(async (_model: string, options: unknown) => ({ response: answer(promptOf(options)) }));
    const result = await transformWithProfile({ run } as unknown as Ai, MEMO_BLANK_LINES, profile, fingerprint, { random: () => 0 });
    expect(result.transformed).not.toBe(MEMO_BLANK_LINES);
    expect(result.diagnostics.evidence).toMatchObject({ thinkingProfile: "missing", thinkingObservations: 0 });
    expect(result.diagnostics.aiFailures).toEqual({});
    for (const [, options] of run.mock.calls) expect(promptOf(options)).not.toContain("counted heads");
  });

  it("says present when there is a profile and none when there is no spoken evidence", () => {
    const withProfile: StyleFingerprint = { ...fingerprint, thinkingProfile: { sampleIds: ["talk"], sourceWordCount: 400, createdAt: "2026-12-02", observations: [{ aspect: "opening", observation: "States the conclusion first.", count: 4 }] } };
    expect(evidenceReport(withProfile, ["A passage."]).thinkingProfile).toBe("present");
    expect(evidenceReport(buildStyleFingerprint(sessions, { ...profile, id: "profile" }), ["A passage."]).thinkingProfile).toBe("none");
    expect(evidenceReport(undefined, ["A passage."]).thinkingProfile).toBe("none");
  });
});
