import { afterEach, describe, expect, it, vi } from "vitest";
import type { StylePreference } from "../src/editor/eventTypes";
import { loadPreferences, loadRevisionPairs, MAX_PAIRS_PER_UPLOAD, revisionStatus, revisionTablesReady, savePreferences, saveRevisionPairs, validateRevisionUpload, type RevisionUpload } from "./revisionStore";
import type { EvidenceDatabase } from "./styleEvidence";

/** Invented revisions by an invented writer. */
const pair = (index: number, overrides: Record<string, unknown> = {}) => ({ before: `The ferry company utilises a smaller boat in winter, crossing ${index}.`, after: `The ferry company uses a smaller boat in winter, crossing ${index}.`, removed: "utilises", inserted: "uses", at: 1_000 * (index + 1), ...overrides });
const upload = (sessionId: string, count = 2, overrides: Partial<RevisionUpload> = {}): RevisionUpload => ({ sessionId, kind: "calibration", register: "formal", pairs: Array.from({ length: count }, (_, index) => pair(index)), ...overrides });
const preference = (statement: string, count = 2, postEdits = 0): StylePreference => ({ statement, count, postEdits });

/** An in-memory stand-in for D1 that answers only for the user id each query is bound to. */
function database(options: { missing?: "both" | "pairs" | "preferences"; failWith?: string } = {}) {
  let pairs: Array<Record<string, unknown>> = []; let preferences: Array<Record<string, unknown>> = [];
  const queries: Array<{ query: string; values: unknown[] }> = [];
  const guard = (query: string) => {
    if (options.failWith) throw new Error(options.failWith);
    if (/revision_pairs/.test(query) && (options.missing === "both" || options.missing === "pairs")) throw new Error("D1_ERROR: no such table: revision_pairs: SQLITE_ERROR");
    if (/style_preferences/.test(query) && (options.missing === "both" || options.missing === "preferences")) throw new Error("D1_ERROR: no such table: style_preferences: SQLITE_ERROR");
  };
  const db: EvidenceDatabase = { prepare: (query) => {
    let values: unknown[] = [];
    const statement = {
      bind: (...bound: unknown[]) => { values = bound; return statement; },
      first: async <T>() => { queries.push({ query, values }); guard(query);
        if (query.includes("FROM style_preferences WHERE user_id")) return (preferences.find((row) => row.user_id === values[0]) ?? null) as T | null;
        return null; },
      all: async <T>() => { queries.push({ query, values }); guard(query);
        const own = pairs.filter((row) => row.user_id === values[0]);
        if (query.includes("GROUP BY session_id, kind")) { const groups = new Map<string, { session_id: unknown; kind: unknown; total: number }>(); for (const row of own) { const key = `${String(row.session_id)}|${String(row.kind)}`; const group = groups.get(key) ?? { session_id: row.session_id, kind: row.kind, total: 0 }; group.total += 1; groups.set(key, group); } return { results: [...groups.values()] as T[] }; }
        if (query.includes("FROM revision_pairs")) return { results: own.slice(0, Number(values[1] ?? own.length)) as T[] };
        return { results: [] as T[] }; },
      run: async () => { queries.push({ query, values }); guard(query);
        if (query.startsWith("DELETE FROM revision_pairs")) pairs = pairs.filter((row) => !(row.user_id === values[0] && row.session_id === values[1]));
        if (query.startsWith("INSERT INTO revision_pairs")) { const [id, user_id, session_id, kind, register, before_text, after_text, removed, inserted, at_ms, created_at] = values; pairs.push({ id, user_id, session_id, kind, register, before_text, after_text, removed, inserted, at_ms, created_at }); }
        if (query.startsWith("INSERT INTO style_preferences")) { const [user_id, preferences_json, updated_at] = values; preferences = [...preferences.filter((row) => row.user_id !== user_id), { user_id, preferences_json, updated_at }]; }
        return {}; },
    };
    return statement;
  } };
  return { db, queries, rows: () => pairs, stored: () => preferences };
}

afterEach(() => { vi.restoreAllMocks(); });

describe("revision upload validation", () => {
  const body = (overrides: Record<string, unknown> = {}) => ({ sessionId: "session-1", kind: "calibration", register: "formal", pairs: [pair(0), pair(1)], ...overrides });

  it("accepts a well formed upload", () => {
    const valid = validateRevisionUpload(body());
    expect(valid).toMatchObject({ ok: true, dropped: 0, upload: { sessionId: "session-1", kind: "calibration", register: "formal" } });
    expect(valid.ok && valid.upload.pairs).toHaveLength(2);
    for (const kind of ["calibration", "speak_edit", "post_edit"]) expect(validateRevisionUpload(body({ kind })).ok).toBe(true);
  });

  it("refuses a wrong envelope", () => {
    for (const wrong of [{ sessionId: "" }, { sessionId: "x".repeat(121) }, { sessionId: 7 }, { kind: "draft" }, { register: "spoken" }, { pairs: "none" }, { pairs: [] }]) expect(validateRevisionUpload(body(wrong)), JSON.stringify(wrong).slice(0, 40)).toMatchObject({ ok: false, status: 400 });
  });

  it("refuses more than 80 pairs in one upload", () => {
    expect(validateRevisionUpload(body({ pairs: Array.from({ length: MAX_PAIRS_PER_UPLOAD }, (_, index) => pair(index)) })).ok).toBe(true);
    expect(validateRevisionUpload(body({ pairs: Array.from({ length: MAX_PAIRS_PER_UPLOAD + 1 }, (_, index) => pair(index)) }))).toMatchObject({ ok: false, status: 400 });
  });

  it("drops a pair that breaks a limit and keeps the rest", () => {
    const valid = validateRevisionUpload(body({ pairs: [
      pair(0),
      pair(1, { after: pair(1).before }),
      pair(2, { before: "" }),
      pair(3, { before: "x".repeat(601) }),
      pair(4, { after: "y".repeat(601) }),
      pair(5, { removed: "z".repeat(301) }),
      pair(6, { inserted: 9 }),
      pair(7, { at: -1 }),
      pair(8, { at: Number.NaN }),
      pair(9, { at: "soon" }),
      "junk", null,
      pair(10, { removed: "" }),
    ] }));
    expect(valid).toMatchObject({ ok: true, dropped: 11 });
    expect(valid.ok && valid.upload.pairs.map((item) => item.at)).toEqual([1_000, 11_000]);
  });

  it("refuses an upload in which no pair is usable", () => {
    expect(validateRevisionUpload(body({ pairs: [pair(0, { after: pair(0).before }), pair(1, { before: "  " })] }))).toMatchObject({ ok: false, status: 400 });
  });
});

describe("revision pair store", () => {
  it("stores a session's pairs and reads the same pairs back", async () => {
    const { db } = database();
    expect(await saveRevisionPairs(db, "user-a", upload("session-1", 3), "2026-12-02T00:00:00.000Z")).toEqual({ pending: false, stored: 3 });
    const loaded = await loadRevisionPairs(db, "user-a");
    expect(loaded).toHaveLength(3);
    expect(loaded[0]).toEqual({ id: "session-1:0", sessionId: "session-1", kind: "calibration", register: "formal", before: pair(0).before, after: pair(0).after, removed: "utilises", inserted: "uses", at: 1_000, createdAt: "2026-12-02T00:00:00.000Z" });
  });

  it("replaces a session's pairs when the same session is saved again", async () => {
    const { db, rows } = database();
    await saveRevisionPairs(db, "user-a", upload("session-1", 4));
    await saveRevisionPairs(db, "user-a", upload("session-2", 2));
    await saveRevisionPairs(db, "user-a", upload("session-1", 1));
    expect(rows().map((row) => row.id).sort()).toEqual(["user-a:session-1:0", "user-a:session-2:0", "user-a:session-2:1"]);
  });

  it("keeps each user's pairs apart, and binds every query to a user id", async () => {
    const { db, queries } = database();
    await saveRevisionPairs(db, "user-a", upload("shared-id", 2));
    await saveRevisionPairs(db, "user-b", upload("shared-id", 1, { kind: "post_edit" }));
    expect(await loadRevisionPairs(db, "user-a")).toHaveLength(2);
    expect(await loadRevisionPairs(db, "user-b")).toHaveLength(1);
    expect(await loadRevisionPairs(db, "user-c")).toEqual([]);
    await savePreferences(db, "user-a", [preference("prefers use where the text had utilise")]);
    expect(await loadPreferences(db, "user-b")).toEqual([]);
    for (const { query, values } of queries) {
      expect(query).toMatch(/user_id/);
      expect(values.some((value) => typeof value === "string" && /^user-[abc]/.test(value)), query).toBe(true);
    }
  });

  it("stores preferences and reads them back, replacing the earlier set", async () => {
    const { db, stored } = database();
    expect(await loadPreferences(db, "user-a")).toEqual([]);
    expect(await savePreferences(db, "user-a", [preference("prefers use where the text had utilise", 3, 1)])).toBe(true);
    expect(await savePreferences(db, "user-a", [preference("prefers so where the text had therefore", 2)])).toBe(true);
    expect(stored()).toHaveLength(1);
    expect(await loadPreferences(db, "user-a")).toEqual([preference("prefers so where the text had therefore", 2)]);
  });

  it("reports sessions, counts by kind and the number of preferences, with no text", async () => {
    const { db } = database();
    await saveRevisionPairs(db, "user-a", upload("session-1", 3));
    await saveRevisionPairs(db, "user-a", upload("session-2", 2, { kind: "post_edit" }));
    await saveRevisionPairs(db, "user-a", upload("session-3", 1, { kind: "speak_edit" }));
    await savePreferences(db, "user-a", [preference("prefers use where the text had utilise"), preference("prefers so where the text had therefore")]);
    const status = await revisionStatus(db, "user-a");
    expect(status).toEqual({ sessions: ["session-1", "session-2", "session-3"], counts: { calibration: 3, speak_edit: 1, post_edit: 2 }, preferences: 2 });
    for (const word of ["ferry", "utilises", "prefers", "therefore"]) expect(JSON.stringify(status)).not.toContain(word);
    expect(await revisionStatus(db, "user-b")).toEqual({ sessions: [], counts: { calibration: 0, speak_edit: 0, post_edit: 0 }, preferences: 0 });
  });

  it("logs nothing when it stores and reads", async () => {
    const logs = [vi.spyOn(console, "log").mockImplementation(() => undefined), vi.spyOn(console, "warn").mockImplementation(() => undefined), vi.spyOn(console, "error").mockImplementation(() => undefined)];
    const { db } = database();
    await saveRevisionPairs(db, "user-a", upload("session-1", 2));
    await savePreferences(db, "user-a", [preference("prefers use where the text had utilise")]);
    await loadRevisionPairs(db, "user-a"); await loadPreferences(db, "user-a"); await revisionStatus(db, "user-a");
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

describe("before migration 0007 is applied", () => {
  it("reads as nothing stored and reports a save as pending", async () => {
    const { db } = database({ missing: "both" });
    expect(await revisionTablesReady(db)).toBe(false);
    expect(await saveRevisionPairs(db, "user-a", upload("session-1"))).toEqual({ pending: true });
    expect(await loadRevisionPairs(db, "user-a")).toEqual([]);
    expect(await loadPreferences(db, "user-a")).toEqual([]);
    expect(await savePreferences(db, "user-a", [preference("prefers use where the text had utilise")])).toBe(false);
    expect(await revisionStatus(db, "user-a")).toEqual({ sessions: [], counts: { calibration: 0, speak_edit: 0, post_edit: 0 }, preferences: 0 });
  });

  it("says the tables are not ready when either one is missing, so no model call is started", async () => {
    expect(await revisionTablesReady(database({ missing: "pairs" }).db)).toBe(false);
    expect(await revisionTablesReady(database({ missing: "preferences" }).db)).toBe(false);
    expect(await revisionTablesReady(database().db)).toBe(true);
  });

  it("does not hide any other database error", async () => {
    const { db } = database({ failWith: "D1_ERROR: database is locked" });
    await expect(revisionTablesReady(db)).rejects.toThrow("database is locked");
    await expect(saveRevisionPairs(db, "user-a", upload("session-1"))).rejects.toThrow("database is locked");
    await expect(loadRevisionPairs(db, "user-a")).rejects.toThrow("database is locked");
    await expect(loadPreferences(db, "user-a")).rejects.toThrow("database is locked");
    await expect(savePreferences(db, "user-a", [])).rejects.toThrow("database is locked");
    await expect(revisionStatus(db, "user-a")).rejects.toThrow("database is locked");
  });
});
