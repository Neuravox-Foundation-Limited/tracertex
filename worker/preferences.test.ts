import { afterEach, describe, expect, it, vi } from "vitest";
import type { StylePreference } from "../src/editor/eventTypes";
import { buildPreferencePrompt, inferPreferences, MAX_PAIRS_SHOWN, MAX_PREFERENCES, mergePreferences, parsePreferences, PREFERENCE_SYSTEM } from "./preferences";

/** Invented revisions by an invented writer. */
const pairs = [
  { before: "The harbour office utilises a paper log for every mooring.", after: "The harbour office uses a paper log for every mooring." },
  { before: "The crew will commence repairs once the tide has dropped.", after: "The crew will start repairs once the tide has dropped." },
  { before: "The slipway is closed, therefore larger boats must wait.", after: "The slipway is closed, so larger boats must wait." },
];
const preference = (statement: string, count = 2, postEdits = 0): StylePreference => ({ statement, count, postEdits });
const existing = [preference("prefers plain verbs where the text had formal ones", 3), preference("prefers so where the text had therefore", 2, 1)];
const reply = (preferences: unknown) => JSON.stringify({ preferences });
const promptOf = (options: unknown) => (options as { messages: Array<{ content: string }> }).messages[1]!.content;

afterEach(() => { vi.restoreAllMocks(); });

describe("preference prompt", () => {
  const prompt = buildPreferencePrompt(pairs, existing);

  it("shows the existing statements numbered and the new pairs as before and after", () => {
    expect(prompt.startsWith("REVISION PREFERENCES")).toBe(true);
    expect(prompt).toContain("<existing_preferences>\n1. prefers plain verbs where the text had formal ones\n2. prefers so where the text had therefore\n</existing_preferences>");
    expect(prompt).toContain(`<revisions>\n1.\nBEFORE: ${pairs[0]!.before}\nAFTER: ${pairs[0]!.after}\n2.\nBEFORE:`);
    expect(buildPreferencePrompt(pairs, [])).toContain("<existing_preferences>\nnone\n</existing_preferences>");
  });

  it("asks for statements of one form, each with a count and the existing statement it repeats", () => {
    expect(prompt).toContain('"prefers X where the text had Y"');
    expect(prompt).toContain("the number of the NEW revisions below that show it");
    expect(prompt).toContain('give that preference\'s number as "existing". Otherwise give null.');
    expect(prompt).toContain('{"preferences":[{"statement":"prefers ... where the text had ...","count":2,"existing":null}]}');
    expect(prompt).toContain("word choice, connectives, sentence construction, or how a claim is qualified");
  });

  it("forbids topics, inferences about the person, typo fixes and factual corrections, and allows an empty answer", () => {
    expect(prompt).toContain("Nothing about topics or content.");
    expect(prompt).toContain("No inferences about personality, identity, demographics, emotion or psychology.");
    expect(prompt).toContain("Do not report a typo fix or a factual correction as a preference.");
    expect(prompt).toContain("It is fine to return none.");
    expect(PREFERENCE_SYSTEM).toContain("never infer personality, identity, demographics, emotion or psychology");
  });
});

describe("preference parser", () => {
  const good = [{ statement: "prefers use where the text had utilise", count: 2, existing: null }, { statement: "prefers so where the text had therefore", count: 1, existing: 2 }];

  it("reads strict JSON, with the existing statement as a zero-based index", () => {
    expect(parsePreferences(reply(good), 3, 2)).toEqual([{ statement: "prefers use where the text had utilise", count: 2 }, { statement: "prefers so where the text had therefore", count: 1, existing: 1 }]);
  });

  it("tolerates code fences, prose around the JSON, a bare array and numbers given as strings", () => {
    const expected = [{ statement: "prefers use where the text had utilise", count: 2 }, { statement: "prefers so where the text had therefore", count: 1, existing: 1 }];
    expect(parsePreferences(`Here are the preferences:\n\`\`\`json\n${reply(good)}\n\`\`\`\nThat is all.`, 3, 2)).toEqual(expected);
    expect(parsePreferences(JSON.stringify(good), 3, 2)).toEqual(expected);
    expect(parsePreferences(reply([{ statement: "Prefers start where the text had commence", count: "2", existing: "1" }]), 3, 2)).toEqual([{ statement: "Prefers start where the text had commence", count: 2, existing: 0 }]);
  });

  it("drops a statement in the wrong form or over the length limit", () => {
    expect(parsePreferences(reply([
      { statement: "The writer likes short words.", count: 2, existing: null },
      { statement: "prefers short words", count: 2, existing: null },
      { statement: `prefers ${"x".repeat(160)} where the text had y`, count: 2, existing: null },
      { statement: "prefers start where the text had commence", count: 2, existing: null },
      "junk", null,
    ]), 3, 0)).toEqual([{ statement: "prefers start where the text had commence", count: 2 }]);
  });

  it("drops a count the new pairs cannot support", () => {
    const item = (count: unknown) => ({ statement: "prefers start where the text had commence", count, existing: null });
    for (const count of [0, -1, 4, 2.5, "many", undefined]) expect(parsePreferences(reply([item(count)]), 3, 0), String(count)).toEqual([]);
    expect(parsePreferences(reply([item(3)]), 3, 0)).toHaveLength(1);
  });

  it("drops a statement that points at an existing preference that is not there", () => {
    const item = (existingIndex: unknown) => ({ statement: "prefers start where the text had commence", count: 1, existing: existingIndex });
    for (const index of [0, 3, -1, 1.5, "first"]) expect(parsePreferences(reply([item(index)]), 3, 2), String(index)).toEqual([]);
    expect(parsePreferences(reply([item(2)]), 3, 2)).toEqual([{ statement: "prefers start where the text had commence", count: 1, existing: 1 }]);
  });

  it("drops a statement that names a personal trait, and a repeat", () => {
    expect(parsePreferences(reply([
      { statement: "prefers confident claims where the text had hedged ones", count: 2, existing: null },
      { statement: "prefers the wording of an educated woman where the text had slang", count: 2, existing: null },
      { statement: "prefers use where the text had utilise", count: 2, existing: null },
      { statement: "Prefers use where the text had utilise", count: 1, existing: null },
    ]), 3, 0)).toEqual([{ statement: "prefers use where the text had utilise", count: 2 }]);
  });

  it("returns nothing for a reply it cannot read, and an empty list for one that holds nothing usable", () => {
    for (const raw of ["", "The writer prefers plain words.", '{"preferences":"none"}', '{"result":[]}', '{"preferences":[{"statement":"prefers']) expect(parsePreferences(raw, 3, 0), raw).toBeUndefined();
    expect(parsePreferences('{"preferences":[]}', 3, 0)).toEqual([]);
    expect(parsePreferences(reply([{ statement: "likes plain words", count: 2, existing: null }]), 3, 0)).toEqual([]);
  });
});

describe("merging preferences", () => {
  it("adds the count onto the existing statement it repeats", () => {
    expect(mergePreferences(existing, [{ statement: "prefers so where the text had thus", count: 2, existing: 1 }], false)).toEqual([preference("prefers so where the text had therefore", 4, 1), preference("prefers plain verbs where the text had formal ones", 3)]);
    // The same statement in other letter case is also a repeat.
    expect(mergePreferences(existing, [{ statement: "Prefers plain verbs where the text had formal ones", count: 1 }], false)[1]).toEqual(preference("prefers plain verbs where the text had formal ones", 4));
  });

  it("tracks how many instances came from corrections of TracerText's own output", () => {
    const merged = mergePreferences(existing, [{ statement: "prefers plain verbs where the text had formal ones", count: 2, existing: 0 }, { statement: "prefers use where the text had utilise", count: 2 }], true);
    expect(merged).toEqual([preference("prefers plain verbs where the text had formal ones", 5, 2), preference("prefers use where the text had utilise", 2, 2), preference("prefers so where the text had therefore", 2, 1)]);
  });

  it("drops a preference seen once, unless a post edit shows it", () => {
    const once = [{ statement: "prefers start where the text had commence", count: 1 }];
    expect(mergePreferences([], once, false)).toEqual([]);
    expect(mergePreferences([], once, true)).toEqual([preference("prefers start where the text had commence", 1, 1)]);
    expect(mergePreferences([preference("prefers start where the text had commence", 1, 0)], [], false)).toEqual([]);
  });

  it("keeps at most twenty, post edits first and then by count", () => {
    const many = Array.from({ length: 30 }, (_, index) => preference(`prefers word ${index} where the text had word ${index + 100}`, 2 + index, index % 10 === 0 ? 1 : 0));
    const merged = mergePreferences(many, [], false);
    expect(merged).toHaveLength(MAX_PREFERENCES);
    expect(merged.slice(0, 3).map((item) => item.postEdits)).toEqual([1, 1, 1]);
    expect(merged.slice(0, 3).map((item) => item.count)).toEqual([22, 12, 2]);
    expect(merged.slice(3).map((item) => item.count)).toEqual([...merged.slice(3).map((item) => item.count)].sort((a, b) => b - a));
    expect(merged[3]!.count).toBe(31);
  });

  it("is pure: the stored list is not changed in place", () => {
    const before = JSON.stringify(existing);
    mergePreferences(existing, [{ statement: "prefers so where the text had therefore", count: 2, existing: 1 }], true);
    expect(JSON.stringify(existing)).toBe(before);
  });
});

describe("inferring preferences", () => {
  it("makes exactly one model call and merges what it returns", async () => {
    const run = vi.fn(async () => ({ response: reply([{ statement: "prefers use where the text had utilise", count: 2, existing: null }, { statement: "prefers so where the text had therefore", count: 1, existing: 2 }]), usage: { neurons: 21.4 } }));
    const result = await inferPreferences({ run } as unknown as Ai, pairs, existing, true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.updated).toBe(true);
    expect(result.neurons).toBe(21.4);
    expect(result.preferences).toEqual([preference("prefers so where the text had therefore", 3, 2), preference("prefers use where the text had utilise", 2, 2), preference("prefers plain verbs where the text had formal ones", 3)]);
  });

  it("shows at most about 25 pairs, spread across the upload", async () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ before: `Sentence ${index} utilises the long word.`, after: `Sentence ${index} uses the short word.` }));
    const prompts: string[] = [];
    const run = vi.fn(async (_model: string, options: unknown) => { prompts.push(promptOf(options)); return { response: '{"preferences":[]}' }; });
    await inferPreferences({ run } as unknown as Ai, many, [], false);
    const prompt = prompts[0]!;
    expect(prompt.match(/^BEFORE: /gm)).toHaveLength(MAX_PAIRS_SHOWN);
    expect(prompt).toContain("Sentence 0 utilises");
    expect(prompt).toContain("Sentence 79 utilises");
  });

  it("makes no call when there is nothing to read", async () => {
    const run = vi.fn(async () => ({ response: '{"preferences":[]}' }));
    expect(await inferPreferences({ run } as unknown as Ai, [], existing, false)).toEqual({ preferences: existing, updated: false, neurons: 0 });
    expect(run).not.toHaveBeenCalled();
  });

  it("returns the existing preferences unchanged when the call fails or the reply cannot be read, and logs no text", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { run: vi.fn(async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }) } as unknown as Ai;
    expect(await inferPreferences(failing, pairs, existing, true)).toEqual({ preferences: existing, updated: false, neurons: 0 });
    expect(await inferPreferences({ run: vi.fn(async () => ({ response: "I could not find any pattern." })) } as unknown as Ai, pairs, existing, true)).toMatchObject({ preferences: existing, updated: false });
    const logged = errors.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("AI_QUOTA_EXHAUSTED");
    for (const word of ["harbour", "utilises", "prefers", "therefore", "slipway"]) expect(logged).not.toContain(word);
  });

  it("counts a readable reply with no preferences as an answer", async () => {
    const result = await inferPreferences({ run: vi.fn(async () => ({ choices: [{ message: { content: '{"preferences":[]}' } }] })) } as unknown as Ai, pairs, existing, false);
    expect(result).toMatchObject({ updated: true });
    expect(result.preferences).toEqual([preference("prefers so where the text had therefore", 2, 1), preference("prefers plain verbs where the text had formal ones", 3)]);
  });
});
