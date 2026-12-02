import { describe, expect, it, vi } from "vitest";
import type { ThinkingProfile, WritingSample } from "../src/editor/eventTypes";
import { buildThinkingPrompt, currentThinkingProfile, MAX_OBSERVATIONS, parseThinkingProfile, spokenCorpusChanged, THINKING_ASPECTS, THINKING_RULES, THINKING_EVIDENCE_WORDS, THINKING_SYSTEM, thinkingEvidence } from "./thinkingProfile";

const talk = (id: string, words: number, kind: WritingSample["kind"] = "spoken"): WritingSample => ({ id, register: "informal", kind, text: Array.from({ length: words }, (_, index) => `${id}word${index}`).join(" "), createdAt: "2026-03-01" });
const reply = (observations: unknown) => JSON.stringify({ observations });
// Each observation says what the speaker does where a default writer does something else, with at least three instances.
const good = [{ aspect: "opening", observation: "Opens with the conclusion where a default writer builds up to it.", count: 6 }, { aspect: "words", observation: "Says \"use\" and \"start\" instead of \"utilise\" and \"commence\".", count: 4 }];
const fakeAi = (response: unknown) => { const run = vi.fn(async () => response); return { ai: { run } as unknown as Ai, run }; };

describe("thinking profile prompt", () => {
  const prompt = buildThinkingPrompt("so the thing is the cost matters most because nobody buys what they cannot afford");

  it("asks about each aspect by name and for a count on every observation", () => {
    for (const aspect of THINKING_ASPECTS) expect(prompt).toContain(`"${aspect}"`);
    expect(THINKING_ASPECTS).toEqual(["opening", "ordering", "examples", "emphasis", "commitment", "words", "connectives"]);
    expect(prompt).toContain("give the number of times you saw it");
    expect(prompt).toContain("Every observation needs a count of at least 3");
    expect(prompt).toContain('"Does X where a default writer does Y."');
    expect(prompt).toContain("An observation that would be true of almost anyone");
    expect(prompt).toContain("No two observations may contradict each other.");
    expect(prompt).toContain("At most 1 observation for each aspect");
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
    expect(parseThinkingProfile(reply([{ aspect: "Connectives", observation: "Links points with \"so\" rather than \"therefore\".", count: "5" }]))).toEqual([{ aspect: "connectives", observation: "Links points with \"so\" rather than \"therefore\".", count: 5 }]);
  });

  it("drops unknown aspects, counts below 3, missing counts and overlong observations", () => {
    const parsed = parseThinkingProfile(reply([
      { aspect: "humour", observation: "Makes a joke before a serious point where a default writer stays plain.", count: 5 },
      { aspect: "opening", observation: "Opens with a question instead of a statement.", count: 2 },
      { aspect: "opening", observation: "Opens with a story rather than a claim." },
      { aspect: "opening", observation: "Opens with a caveat instead of the claim.", count: 3.5 },
      { aspect: "examples", observation: `${"x".repeat(260)} rather than y`, count: 4 },
      { aspect: "examples", observation: "Gives a concrete case right after the claim, where a default writer explains first.", count: 3 },
      "junk", null,
    ]));
    expect(parsed).toEqual([{ aspect: "examples", observation: "Gives a concrete case right after the claim, where a default writer explains first.", count: 3 }]);
  });

  it("drops an observation with no contrast, however often it was seen", () => {
    // The owner's first profile was made of observations like these: true of almost anyone, and nothing to act on.
    const generic = [{ aspect: "connectives", observation: "Uses because to introduce reasons.", count: 9 }, { aspect: "examples", observation: "Uses concrete cases to support points.", count: 6 }, { aspect: "commitment", observation: "Uses hedges to qualify claims.", count: 5 }];
    expect(parseThinkingProfile(reply(generic))).toEqual([]);
    expect(parseThinkingProfile(reply([...generic, good[0]]))).toEqual([good[0]]);
  });

  it("drops anything that names a personal trait or talks about sentence form", () => {
    const parsed = parseThinkingProfile(reply([
      { aspect: "commitment", observation: "Sounds confident rather than hedged.", count: 7 },
      { aspect: "commitment", observation: "The speaker is probably a young educated woman, unlike most.", count: 3 },
      { aspect: "emphasis", observation: "Shows an anxious personality instead of calm.", count: 4 },
      { aspect: "ordering", observation: "Uses short sentences with few commas instead of long ones.", count: 9 },
      { aspect: "ordering", observation: "Prefers long run-on sentences without punctuation rather than stops.", count: 4 },
      { aspect: "commitment", observation: "States a claim flatly where a default writer would hedge it.", count: 5 },
    ]));
    expect(parsed).toEqual([{ aspect: "commitment", observation: "States a claim flatly where a default writer would hedge it.", count: 5 }]);
  });

  it("keeps one observation for an aspect, the best supported, so two cannot contradict each other", () => {
    const pair = [{ aspect: "commitment", observation: "Hedges a claim where a default writer states it flatly.", count: 3 }, { aspect: "commitment", observation: "States a claim flatly where a default writer would hedge it.", count: 8 }];
    expect(parseThinkingProfile(reply(pair))).toEqual([pair[1]]);
    expect(parseThinkingProfile(reply([...pair].reverse()))).toEqual([pair[1]]);
    const many = THINKING_ASPECTS.flatMap((aspect) => Array.from({ length: 4 }, (_, index) => ({ aspect, observation: `Does habit ${index} for ${aspect} where a default writer does not.`, count: 3 + index })));
    const parsed = parseThinkingProfile(reply(many))!;
    expect(parsed).toHaveLength(THINKING_ASPECTS.length);
    expect(parsed.length).toBeLessThanOrEqual(MAX_OBSERVATIONS);
    for (const item of parsed) expect(item.count).toBe(6);
    expect(parseThinkingProfile(reply([good[0], good[0]]))).toEqual([good[0]]);
  });

  it("returns nothing for a reply it cannot read, and an empty list for one that holds nothing usable", () => {
    for (const raw of ["", "The speaker makes clear points.", '{"observations":"none"}', '{"profile":[]}', '{"observations":[{"aspect":"opening"']) expect(parseThinkingProfile(raw), raw).toBeUndefined();
    expect(parseThinkingProfile('{"observations":[]}')).toEqual([]);
    expect(parseThinkingProfile(reply([{ aspect: "opening", observation: "Seen once instead of often.", count: 1 }]))).toEqual([]);
  });
});

describe("thinking profile cache", () => {
  const cached: ThinkingProfile = { sampleIds: ["a", "b"], sourceWordCount: 900, createdAt: "2026-02-01", observations: good as ThinkingProfile["observations"], rules: THINKING_RULES };

  it("decides from the set of spoken samples whether the corpus changed", () => {
    expect(spokenCorpusChanged(cached, ["a", "b"])).toBe(false);
    expect(spokenCorpusChanged(cached, ["b", "a"])).toBe(false);
    expect(spokenCorpusChanged(cached, ["a"])).toBe(true);
    expect(spokenCorpusChanged(cached, ["a", "b", "c"])).toBe(true);
    expect(spokenCorpusChanged(cached, ["a", "c"])).toBe(true);
    expect(spokenCorpusChanged(undefined, ["a"])).toBe(true);
    expect(spokenCorpusChanged(undefined, [])).toBe(false);
  });

  it("rebuilds a profile that was built under older rules, even when the spoken samples are the same", async () => {
    const old: ThinkingProfile = { ...cached, rules: undefined };
    expect(spokenCorpusChanged(old, ["a", "b"])).toBe(true);
    const { ai, run } = fakeAi({ response: reply(good) });
    const result = await currentThinkingProfile(ai, [talk("a", 400), talk("b", 400)], old, "2026-03-05T00:00:00.000Z");
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.profile).toMatchObject({ rules: THINKING_RULES, observations: good });
  });

  it("stores an empty profile when the speech shows nothing distinctive, so it is not asked again", async () => {
    const { ai } = fakeAi({ response: reply([{ aspect: "connectives", observation: "Uses because to introduce reasons.", count: 9 }]) });
    const built = await currentThinkingProfile(ai, [talk("a", 400)], undefined, "2026-03-05T00:00:00.000Z");
    expect(built).toEqual({ refreshed: true, profile: { sampleIds: ["a"], sourceWordCount: 400, createdAt: "2026-03-05T00:00:00.000Z", observations: [], rules: THINKING_RULES } });
    const again = fakeAi({ response: reply(good) });
    expect((await currentThinkingProfile(again.ai, [talk("a", 400)], built.profile)).refreshed).toBe(false);
    expect(again.run).not.toHaveBeenCalled();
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
    expect(result).toEqual({ refreshed: true, profile: { sampleIds: ["a", "b", "c"], sourceWordCount: 1150, createdAt: "2026-03-05T00:00:00.000Z", observations: good, rules: THINKING_RULES } });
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
