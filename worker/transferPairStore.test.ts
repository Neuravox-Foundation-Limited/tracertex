import { afterEach, describe, expect, it, vi } from "vitest";
import type { TransferPair } from "../src/editor/eventTypes";
import type { HeldOutReport } from "./heldOut";
import type { EvidenceDatabase } from "./styleEvidence";
import { currentCorpusKey, loadPairs, pairStatus, rebuildPairs, replacePairs, saveHeldOut, type PairBuildSummary, pairTablesReady } from "./transferPairStore";

/** Invented prose for an invented writer: sentences of the kind a pair is built from. */
const PROSE = [
  "The ferry timetable changes every October, when the smaller boat takes over the morning crossing.",
  "Islanders who work on the mainland plan their week around that change, because the first sailing moves by forty minutes.",
  "The harbour office posts the new times on the quay a fortnight before they take effect.",
  "Last year the notice went up late, and three school buses waited on the wrong side of the water.",
  "The council has since asked for a month of warning, which the ferry company says it can give.",
  "Nobody expects the timetable itself to improve, but people would like to know what it is.",
].join(" ");

interface Tables { pairs: Array<Record<string, unknown>>; builds: Array<Record<string, unknown>>; sessions: Array<{ id: string; user_id: string; final_document: string; task_type: string; completed_at: string }>; samples: Array<{ id: string; user_id: string; register: string; kind: string; text: string; created_at: string }> }

/** An in-memory stand-in for D1 that answers only for the user id each query is bound to. */
function database(options: { missingTables?: boolean; failWith?: string } = {}) {
  const tables: Tables = { pairs: [], builds: [], sessions: [], samples: [] };
  const queries: Array<{ query: string; values: unknown[] }> = [];
  const guard = (query: string) => {
    if (options.failWith) throw new Error(options.failWith);
    if (options.missingTables && /transfer_pair/.test(query)) throw new Error(`D1_ERROR: no such table: ${/transfer_pair_builds/.test(query) ? "transfer_pair_builds" : "transfer_pairs"}: SQLITE_ERROR`);
  };
  const db: EvidenceDatabase = { prepare: (query) => {
    let values: unknown[] = [];
    const statement = {
      bind: (...bound: unknown[]) => { values = bound; return statement; },
      first: async <T>() => { queries.push({ query, values }); guard(query);
        if (query.includes("FROM transfer_pair_builds")) return (tables.builds.find((row) => row.user_id === values[0]) ?? null) as T | null;
        return null; },
      all: async <T>() => { queries.push({ query, values }); guard(query);
        if (query.includes("FROM transfer_pairs")) return { results: tables.pairs.filter((row) => row.user_id === values[0]).sort((a, b) => String(a.id).localeCompare(String(b.id))) as T[] };
        if (query.includes("FROM sessions")) return { results: tables.sessions.filter((row) => row.user_id === values[0]).map((row) => ({ ...row, prompt_id: "p", prompt: "Prompt", started_at: row.completed_at, style_eligible: 1 })) as T[] };
        if (query.includes("FROM writing_samples")) return { results: tables.samples.filter((row) => row.user_id === values[0]) as T[] };
        return { results: [] as T[] }; },
      run: async () => { queries.push({ query, values }); guard(query);
        if (query.startsWith("DELETE FROM transfer_pairs")) tables.pairs = tables.pairs.filter((row) => row.user_id !== values[0]);
        if (query.startsWith("INSERT INTO transfer_pairs")) { const [id, user_id, source_id, kind, register, origin, sentence_function, neutral, original, neutral_words, original_words, created_at] = values; tables.pairs.push({ id, user_id, source_id, kind, register, origin, sentence_function, neutral, original, neutral_words, original_words, created_at }); }
        if (query.startsWith("INSERT INTO transfer_pair_builds")) { const [user_id, corpus_key, built_at, summary_json] = values; tables.builds = [...tables.builds.filter((row) => row.user_id !== user_id), { user_id, corpus_key, built_at, summary_json, held_out_json: null }]; }
        if (query.startsWith("UPDATE transfer_pair_builds")) { const row = tables.builds.find((item) => item.user_id === values[1]); if (row) row.held_out_json = values[0]; }
        return {}; },
    };
    return statement;
  } };
  return { db, tables, queries };
}

const pair = (id: string, overrides: Partial<TransferPair> = {}): TransferPair => ({ id, sourceId: "source-1", kind: "written", register: "formal", origin: "generated", sentenceFunction: "claim", neutral: `A generic rendering of passage ${id} in plain words.`, original: `The writer's own passage ${id}, put their way.`, neutralWords: 9, originalWords: 8, ...overrides });
const summary = (kept: number): PairBuildSummary => ({ passages: kept, kept, rejected: { empty: 0, identical: 0, facts: 0, names: 0, length: 0 }, natural: 0, modelCalls: 1, neurons: 12, aiFailures: {}, counts: { total: kept, formal: kept, informal: 0, spoken: 0, natural: 0 } });
const heldOut: HeldOutReport = { status: "completed", pairs: 10, heldOut: 2, converted: 2, overlapGeneric: .52, overlapConverted: .61, overlapGain: .09, improved: 2, modelCalls: 2, neurons: 18, aiFailures: {} };

/** A stand-in model. It answers a batch of passages with one reworded line each, different enough to pass the filter. */
function standIn(reply?: (prompt: string) => string) {
  const run = vi.fn(async (_model: string, options: unknown) => {
    const prompt = (options as { messages: Array<{ content: string }> }).messages[1]!.content;
    if (reply) return { response: reply(prompt) };
    const passages = prompt.match(/<passages>\n([\s\S]*?)\n<\/passages>/)?.[1]?.split("\n") ?? [];
    return { response: passages.map((line) => { const [number, ...rest] = line.split(": "); const words = rest.join(": ").replace(/[.,]/g, "").split(" "); return `${number}: It is the case that ${words.slice(Math.floor(words.length / 2)).join(" ")} and also ${words.slice(0, Math.floor(words.length / 2)).join(" ").toLowerCase()}.`; }).join("\n"), usage: { neurons: 7 } };
  });
  return { ai: { run } as unknown as Ai, run };
}
const seedCorpus = (tables: Tables, userId = "user-a") => { tables.sessions.push({ id: "s1", user_id: userId, final_document: PROSE, task_type: "explanation", completed_at: "2026-01-01" }, { id: "s2", user_id: userId, final_document: PROSE.replace(/ferry/g, "tram").replace(/harbour/g, "depot"), task_type: "argument", completed_at: "2026-01-02" }); };

afterEach(() => { vi.restoreAllMocks(); });

describe("loading pairs", () => {
  it("returns nothing when the table does not exist yet, so a transform never fails on a missing migration", async () => {
    const { db } = database({ missingTables: true });
    expect(await loadPairs(db, "user-a")).toEqual([]);
    expect(await pairStatus(db, "user-a", "any-key")).toEqual({ built: false, counts: { total: 0, formal: 0, informal: 0, spoken: 0, natural: 0 }, stale: true });
  });

  it("does not hide any other database error", async () => {
    const { db } = database({ failWith: "D1_ERROR: database is locked" });
    await expect(loadPairs(db, "user-a")).rejects.toThrow("database is locked");
    await expect(pairStatus(db, "user-a")).rejects.toThrow("database is locked");
  });

  it("stores a set of pairs and reads the same pairs back", async () => {
    const { db } = database();
    const pairs = [pair("s1:0:0"), pair("s1:0:1", { register: "informal", sentenceFunction: "evidence" }), pair("talk:1:0", { kind: "spoken", register: "informal" }), pair("e1:natural:0", { kind: "edited", origin: "natural" })];
    await replacePairs(db, "user-a", pairs, "key-1", summary(4), "2026-12-03T00:00:00.000Z");
    expect((await loadPairs(db, "user-a")).sort((a, b) => a.id.localeCompare(b.id))).toEqual([...pairs].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it("keeps each user's pairs apart, and binds every query to a user id", async () => {
    const { db, queries } = database();
    await replacePairs(db, "user-a", [pair("s1:0:0"), pair("s1:0:1")], "key-a", summary(2));
    await replacePairs(db, "user-b", [pair("s1:0:0")], "key-b", summary(1));
    expect(await loadPairs(db, "user-a")).toHaveLength(2);
    expect(await loadPairs(db, "user-b")).toHaveLength(1);
    expect(await loadPairs(db, "user-c")).toEqual([]);
    // Replacing one user's pairs leaves the other's alone.
    await replacePairs(db, "user-a", [], "key-a2", summary(0));
    expect(await loadPairs(db, "user-b")).toHaveLength(1);
    await saveHeldOut(db, "user-b", heldOut);
    await pairStatus(db, "user-b");
    for (const { query, values } of queries) { expect(query, query).toMatch(/user_id/); expect(values.some((value) => typeof value === "string" && value.startsWith("user-")), query).toBe(true); }
  });
});

describe("pair status", () => {
  it("counts pairs by what they may be used for, and says when they are out of date", async () => {
    const { db } = database();
    expect(await pairStatus(db, "user-a", "key-1")).toMatchObject({ built: false, stale: true, counts: { total: 0 } });
    await replacePairs(db, "user-a", [pair("a"), pair("b"), pair("c", { register: "informal" }), pair("d", { kind: "spoken", register: "informal" }), pair("e", { kind: "edited", origin: "natural" })], "key-1", summary(5), "2026-12-03T00:00:00.000Z");
    const current = await pairStatus(db, "user-a", "key-1");
    expect(current).toMatchObject({ built: true, stale: false, corpusKey: "key-1", builtAt: "2026-12-03T00:00:00.000Z", counts: { total: 5, formal: 3, informal: 1, spoken: 1, natural: 1 } });
    expect(current.summary).toEqual(summary(5));
    expect((await pairStatus(db, "user-a", "key-2")).stale).toBe(true);
    expect((await pairStatus(db, "user-a")).stale).toBe(false);
  });

  it("stores the held-out numbers and returns them, and clears them when the pairs are rebuilt", async () => {
    const { db } = database();
    await replacePairs(db, "user-a", [pair("a")], "key-1", summary(1));
    expect((await pairStatus(db, "user-a")).heldOut).toBeUndefined();
    await saveHeldOut(db, "user-a", heldOut);
    expect((await pairStatus(db, "user-a")).heldOut).toEqual(heldOut);
    await replacePairs(db, "user-a", [pair("a"), pair("b")], "key-2", summary(2));
    expect((await pairStatus(db, "user-a")).heldOut).toBeUndefined();
  });

  it("carries no pair text", async () => {
    const { db } = database();
    await replacePairs(db, "user-a", [pair("a"), pair("b")], "key-1", summary(2));
    await saveHeldOut(db, "user-a", heldOut);
    const serialised = JSON.stringify(await pairStatus(db, "user-a", "key-1"));
    for (const word of ["generic rendering", "put their way", "passage a", "plain words"]) expect(serialised).not.toContain(word);
  });
});

describe("building pairs", () => {
  it("builds from the writing the server holds, stores the pairs and returns numbers only", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, tables } = database(); seedCorpus(tables);
    const { ai, run } = standIn();
    const result = await rebuildPairs(db, ai, "user-a", { now: "2026-12-03T00:00:00.000Z" });
    expect(run).toHaveBeenCalled();
    expect(result).toMatchObject({ rebuilt: true, failed: false, built: true, stale: false });
    expect(result.counts.total).toBeGreaterThan(0);
    expect(result.summary).toMatchObject({ kept: result.counts.total, modelCalls: run.mock.calls.length, neurons: 7 * run.mock.calls.length });
    expect(await loadPairs(db, "user-a")).toHaveLength(result.counts.total);
    expect(result.corpusKey).toBe(await currentCorpusKey(db, "user-a"));
    const out = `${JSON.stringify(result)}\n${log.mock.calls.map((call) => String(call[0])).join("\n")}`;
    for (const word of ["ferry", "timetable", "harbour", "It is the case"]) expect(out).not.toContain(word);
  });

  it("makes no model call when the corpus has not changed", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, tables } = database(); seedCorpus(tables);
    await rebuildPairs(db, standIn().ai, "user-a");
    const second = standIn();
    const result = await rebuildPairs(db, second.ai, "user-a");
    expect(second.run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ rebuilt: false, failed: false, stale: false });
  });

  it("builds again when forced, and when the corpus changes", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, tables } = database(); seedCorpus(tables);
    await rebuildPairs(db, standIn().ai, "user-a");
    const forced = standIn();
    expect((await rebuildPairs(db, forced.ai, "user-a", { force: true })).rebuilt).toBe(true);
    expect(forced.run).toHaveBeenCalled();
    tables.samples.push({ id: "w1", user_id: "user-a", register: "formal", kind: "written", text: PROSE.replace(/ferry/g, "bridge"), created_at: "2026-02-01" });
    const changed = standIn();
    expect((await rebuildPairs(db, changed.ai, "user-a")).rebuilt).toBe(true);
    expect(changed.run).toHaveBeenCalled();
  });

  it("leaves the stored pairs as they were when the model cannot be reached", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db, tables } = database(); seedCorpus(tables);
    const first = await rebuildPairs(db, standIn().ai, "user-a");
    const before = await loadPairs(db, "user-a");
    const failing = { run: vi.fn(async () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }) } as unknown as Ai;
    const result = await rebuildPairs(db, failing, "user-a", { force: true });
    expect(result).toMatchObject({ rebuilt: false, failed: true, aiFailures: { AI_QUOTA_EXHAUSTED: 1 } });
    expect(result.counts).toEqual(first.counts);
    expect(await loadPairs(db, "user-a")).toEqual(before);
    for (const call of errors.mock.calls) for (const word of ["ferry", "timetable", "harbour"]) expect(String(call[0])).not.toContain(word);
  });

  it("stores an empty set when the model answers and the filter keeps nothing", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, tables } = database(); seedCorpus(tables);
    await rebuildPairs(db, standIn().ai, "user-a");
    // A model that copies each passage back gives pairs that teach nothing, and all are dropped.
    const echo = standIn((prompt) => prompt.match(/<passages>\n([\s\S]*?)\n<\/passages>/)![1]!);
    const result = await rebuildPairs(db, echo.ai, "user-a", { force: true });
    expect(result).toMatchObject({ rebuilt: true, failed: false, counts: { total: 0 } });
    expect(result.summary!.rejected.identical).toBeGreaterThan(0);
    expect(await loadPairs(db, "user-a")).toEqual([]);
  });
});

describe("before migration 0006 is applied", () => {
  const without = (message: string) => ({ prepare: () => ({ bind: () => ({ first: async () => { throw new Error(message); } }) }) }) as unknown as Parameters<typeof pairTablesReady>[0];
  const withTables = { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as unknown as Parameters<typeof pairTablesReady>[0];

  it("says the tables are not there, so a build is not started and no model call is spent", async () => {
    expect(await pairTablesReady(without("D1_ERROR: no such table: transfer_pair_builds: SQLITE_ERROR"))).toBe(false);
    expect(await pairTablesReady(without("D1_ERROR: no such table: transfer_pairs: SQLITE_ERROR"))).toBe(false);
    expect(await pairTablesReady(withTables)).toBe(true);
  });

  it("does not hide any other database error", async () => {
    await expect(pairTablesReady(without("D1_ERROR: database is locked"))).rejects.toThrow("database is locked");
  });
});
