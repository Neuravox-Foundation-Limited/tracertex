import { describe, expect, it, vi } from "vitest";
import type { ThinkingProfile, WritingSample } from "../src/editor/eventTypes";
import { buildThinkingPrompt, currentThinkingProfile, MAX_OBSERVATIONS, parseThinkingProfile, spokenCorpusChanged, THINKING_ASPECTS, THINKING_EVIDENCE_WORDS, THINKING_SYSTEM, thinkingEvidence } from "./thinkingProfile";

const talk = (id: string, words: number, kind: WritingSample["kind"] = "spoken"): WritingSample => ({ id, register: "informal", kind, text: Array.from({ length: words }, (_, index) => `${id}word${index}`).join(" "), createdAt: "2026-03-01" });
const reply = (observations: unknown) => JSON.stringify({ observations });
const good = [{ aspect: "opening", observation: "Opens a point with the claim and gives the reason after it.", count: 6 }, { aspect: "words", observation: "Reaches for \"plainly\" and \"in practice\".", count: 4 }];
const fakeAi = (response: unknown) => { const run = vi.fn(async () => response); return { ai: { run } as unknown as Ai, run }; };

describe("thinking profile prompt", () => {
  const prompt = buildThinkingPrompt("so the thing is the cost matters most because nobody buys what they cannot afford");

  it("asks about each aspect by name and for a count on every observation", () => {
    for (const aspect of THINKING_ASPECTS) expect(prompt).toContain(`"${aspect}"`);
    expect(THINKING_ASPECTS).toEqual(["opening", "ordering", "examples", "emphasis", "commitment", "words", "connectives"]);
    expect(prompt).toContain("give the number of times you saw it");
    expect(prompt).toContain("Every observation needs a count of at least 2");
    expect(prompt).toContain('{"observations":[{"aspect":');
    expect(prompt).toContain("<transcript>\nso the thing is the cost matters most");
  });

  it("forbids inferences about the person and about the topics", () => {
    expect(prompt).toContain("No inferences about personality, identity, demographics, emotion, intelligence, education or psychology.");
    expect(prompt).toContain("Nothing about the topics discussed.");
    expect(THINKING_SYSTEM).toContain("never infer personality, identity, demographics, emotion or psychology");
  });

  it("says the transcript has no punctuation on purpose and forbids comments on sentence form", () => {
    expect(prompt).toContain("has no punctuation and no sentence boundaries");
    expect(prompt).toContain("Do not comment on sentence length, sentence structure or punctuation.");
  });
});

describe("thinking profile parser", () => {
  it("reads strict JSON", () => {
    expect(parseThinkingProfile(reply(good))).toEqual(good);
  });

  it("tolerates code fences, prose around the JSON, a bare array and a count given as a string", () => {
    expect(parseThinkingProfile(`Here is the profile:\n\`\`\`json\n${reply(good)}\n\`\`\`\nHope this helps.`)).toEqual(good);
    expect(parseThinkingProfile(JSON.stringify(good))).toEqual(good);
    expect(parseThinkingProfile(reply([{ aspect: "Connectives", observation: "Links points with \"so\" and \"because\".", count: "5" }]))).toEqual([{ aspect: "connectives", observation: "Links points with \"so\" and \"because\".", count: 5 }]);
  });

  it("drops unknown aspects, counts below 2, missing counts and overlong observations", () => {
    const parsed = parseThinkingProfile(reply([
      { aspect: "humour", observation: "Makes jokes before a serious point.", count: 5 },
      { aspect: "opening", observation: "Seen only once.", count: 1 },
      { aspect: "opening", observation: "No count given." },
      { aspect: "opening", observation: "Half a time.", count: 2.5 },
      { aspect: "examples", observation: "x".repeat(260), count: 4 },
      { aspect: "examples", observation: "Gives a concrete case right after the claim.", count: 3 },
      "junk", null,
    ]));
    expect(parsed).toEqual([{ aspect: "examples", observation: "Gives a concrete case right after the claim.", count: 3 }]);
  });

  it("drops anything that names a personal trait or talks about sentence form", () => {
    const parsed = parseThinkingProfile(reply([
      { aspect: "commitment", observation: "Sounds confident and rarely hedges.", count: 7 },
      { aspect: "commitment", observation: "The speaker is probably a young educated woman.", count: 3 },
      { aspect: "emphasis", observation: "Shows an anxious personality when pressed.", count: 2 },
      { aspect: "ordering", observation: "Uses short sentences with few commas.", count: 9 },
      { aspect: "ordering", observation: "Prefers long run-on sentences without punctuation.", count: 4 },
      { aspect: "commitment", observation: "States a claim flatly and adds a condition after it.", count: 5 },
    ]));
    expect(parsed).toEqual([{ aspect: "commitment", observation: "States a claim flatly and adds a condition after it.", count: 5 }]);
  });

  it("keeps at most 3 observations for an aspect, at most 14 in all, and no duplicates", () => {
    const many = THINKING_ASPECTS.flatMap((aspect) => Array.from({ length: 5 }, (_, index) => ({ aspect, observation: `Habit ${index} seen for ${aspect}.`, count: 3 })));
    const parsed = parseThinkingProfile(reply([...many, many[0]]))!;
    expect(parsed).toHaveLength(MAX_OBSERVATIONS);
    for (const aspect of THINKING_ASPECTS) expect(parsed.filter((item) => item.aspect === aspect).length).toBeLessThanOrEqual(3);
    expect(parseThinkingProfile(reply([good[0], good[0]]))).toEqual([good[0]]);
  });

  it("returns nothing for a reply it cannot use", () => {
    for (const raw of ["", "The speaker makes clear points.", '{"observations":"none"}', '{"profile":[]}', '{"observations":[]}', '{"observations":[{"aspect":"opening"', reply([{ aspect: "opening", observation: "Seen once.", count: 1 }])]) expect(parseThinkingProfile(raw), raw).toBeUndefined();
  });
});

describe("thinking profile cache", () => {
  const cached: ThinkingProfile = { sampleIds: ["a", "b"], sourceWordCount: 900, createdAt: "2026-02-01", observations: good as ThinkingProfile["observations"] };

  it("decides from the set of spoken samples whether the corpus changed", () => {
    expect(spokenCorpusChanged(cached, ["a", "b"])).toBe(false);
    expect(spokenCorpusChanged(cached, ["b", "a"])).toBe(false);
    expect(spokenCorpusChanged(cached, ["a"])).toBe(true);
    expect(spokenCorpusChanged(cached, ["a", "b", "c"])).toBe(true);
    expect(spokenCorpusChanged(cached, ["a", "c"])).toBe(true);
    expect(spokenCorpusChanged(undefined, ["a"])).toBe(true);
    expect(spokenCorpusChanged(undefined, [])).toBe(false);
  });

  it("reuses the cached profile with no model call when the spoken samples are the same", async () => {
    const { ai, run } = fakeAi({ response: reply(good) });
    const result = await currentThinkingProfile(ai, [talk("b", 400), talk("a", 400), talk("essay", 400, "written")], cached);
    expect(result).toEqual({ profile: cached, refreshed: false });
    expect(run).not.toHaveBeenCalled();
  });

  it("has no profile and makes no call when there are no spoken samples", async () => {
    const { ai, run } = fakeAi({ response: reply(good) });
    expect(await currentThinkingProfile(ai, [talk("essay", 400, "written"), talk("edit", 400, "edited")], cached)).toEqual({ profile: undefined, refreshed: false });
    expect(run).not.toHaveBeenCalled();
  });

  it("builds a new profile with one call when a spoken sample is added", async () => {
    const { ai, run } = fakeAi({ choices: [{ message: { content: reply(good) } }] });
    const result = await currentThinkingProfile(ai, [talk("a", 400), talk("b", 400), talk("c", 350)], cached, "2026-03-05T00:00:00.000Z");
    expect(run).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ refreshed: true, profile: { sampleIds: ["a", "b", "c"], sourceWordCount: 1150, createdAt: "2026-03-05T00:00:00.000Z", observations: good } });
  });

  it("keeps the cached profile when the call fails or the reply cannot be used, and logs no text", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { run: vi.fn(async () => { throw new Error("upstream"); }) } as unknown as Ai;
    expect(await currentThinkingProfile(failing, [talk("c", 400)], cached)).toEqual({ profile: cached, refreshed: false });
    expect(await currentThinkingProfile(fakeAi({ response: "I cannot help with that." }).ai, [talk("c", 400)], cached)).toEqual({ profile: cached, refreshed: false });
    expect(await currentThinkingProfile(fakeAi({ response: "nothing" }).ai, [talk("c", 400)], undefined)).toEqual({ profile: undefined, refreshed: false });
    expect(errors.mock.calls.map((call) => String(call[0])).join("\n")).not.toContain("cword");
    errors.mockRestore();
  });

  it("shows the model at most about 4,000 cleaned words, shared across the spoken samples", () => {
    const evidence = thinkingEvidence([talk("a", 6000), talk("b", 500), talk("essay", 3000, "written")]);
    const shown = evidence.transcript.split(/\s+/);
    expect(shown).toHaveLength(THINKING_EVIDENCE_WORDS);
    expect(shown.filter((word) => word.startsWith("bword"))).toHaveLength(500);
    expect(shown.filter((word) => word.startsWith("aword"))).toHaveLength(3500);
    expect(shown.some((word) => word.startsWith("essay"))).toBe(false);
    expect(evidence.wordCount).toBe(6500);
    expect(thinkingEvidence([]).transcript).toBe("");
  });
});
