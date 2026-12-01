import { describe, expect, it } from "vitest";
import { addSample, corpusGrewMeaningfully, deleteSample, listSamples, loadSamples, MAX_SAMPLES_PER_USER, MAX_SAMPLE_CHARACTERS, sessionIdsWithText, validateSample, type EvidenceDatabase } from "./styleEvidence";

const text = (words: number) => Array.from({ length: words }, (_, index) => `word${index}`).join(" ");

interface Row { id: string; user_id: string; register: string; text: string; word_count: number; created_at: string }

/** An in-memory stand-in that answers only for the user id each query is bound to. */
function database(seed: Row[] = [], sessions: Array<{ id: string; user_id: string; final_document: string | null }> = []) {
  const rows = [...seed]; const queries: Array<{ query: string; values: unknown[] }> = [];
  const db: EvidenceDatabase = { prepare: (query) => {
    let values: unknown[] = [];
    const statement = {
      bind: (...bound: unknown[]) => { values = bound; return statement; },
      first: async <T>() => { queries.push({ query, values });
        if (query.includes("COUNT(*)")) return { total: rows.filter((row) => row.user_id === values[0]).length } as T;
        return (rows.find((row) => row.id === values[0] && row.user_id === values[1]) ?? null) as T | null; },
      all: async <T>() => { queries.push({ query, values });
        if (query.includes("FROM sessions")) return { results: sessions.filter((item) => item.user_id === values[0] && item.final_document) as T[] };
        return { results: rows.filter((row) => row.user_id === values[0]).sort((a, b) => b.created_at.localeCompare(a.created_at)) as T[] }; },
      run: async () => { queries.push({ query, values });
        if (query.startsWith("INSERT")) rows.push({ id: String(values[0]), user_id: String(values[1]), register: String(values[2]), text: String(values[3]), word_count: Number(values[4]), created_at: String(values[5]) });
        if (query.startsWith("DELETE")) { const index = rows.findIndex((row) => row.id === values[0] && row.user_id === values[1]); if (index >= 0) rows.splice(index, 1); }
        return {}; },
    };
    return statement;
  } };
  return { db, rows, queries };
}

const row = (id: string, userId: string, createdAt = "2026-01-01T00:00:00.000Z"): Row => ({ id, user_id: userId, register: "formal", text: text(120), word_count: 120, created_at: createdAt });

describe("writing sample validation", () => {
  it("requires the statement that the writing is the user's own", () => {
    expect(validateSample({ text: text(150), register: "formal" })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "formal", attestedOwn: "true" })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "formal", attestedOwn: true })).toMatchObject({ ok: true, register: "formal" });
  });

  it("requires a register of formal or informal", () => {
    expect(validateSample({ text: text(150), attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "casual", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "informal", attestedOwn: true })).toMatchObject({ ok: true, register: "informal" });
  });

  it("requires at least 100 words and rejects oversized text", () => {
    expect(validateSample({ text: text(99), register: "formal", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(100), register: "formal", attestedOwn: true })).toMatchObject({ ok: true });
    expect(validateSample({ text: 42, register: "formal", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: "long ".repeat(MAX_SAMPLE_CHARACTERS / 4), register: "formal", attestedOwn: true })).toMatchObject({ ok: false, status: 413 });
  });
});

describe("writing samples are scoped to their owner", () => {
  it("stores a valid sample for the signed-in user and returns metadata only", async () => {
    const { db, rows } = database();
    const result = await addSample(db, "user-a", { text: text(140), register: "informal", attestedOwn: true }, "2026-02-01T00:00:00.000Z", "sample-1");
    expect(result).toEqual({ ok: true, sample: { id: "sample-1", register: "informal", wordCount: 140, createdAt: "2026-02-01T00:00:00.000Z" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: "user-a", word_count: 140 });
  });

  it("stores nothing when validation fails", async () => {
    const { db, rows } = database();
    expect(await addSample(db, "user-a", { text: text(140), register: "formal" })).toMatchObject({ ok: false });
    expect(rows).toHaveLength(0);
  });

  it("lists only the user's own samples, without their text", async () => {
    const { db } = database([row("a1", "user-a", "2026-01-02T00:00:00.000Z"), row("b1", "user-b"), row("a2", "user-a", "2026-01-03T00:00:00.000Z")]);
    const listed = await listSamples(db, "user-a");
    expect(listed.map((item) => item.id)).toEqual(["a2", "a1"]);
    expect(Object.keys(listed[0]!).sort()).toEqual(["createdAt", "id", "register", "wordCount"]);
    expect((await loadSamples(db, "user-b")).map((item) => item.id)).toEqual(["b1"]);
  });

  it("deletes only a sample that belongs to the user", async () => {
    const { db, rows } = database([row("a1", "user-a"), row("b1", "user-b")]);
    expect(await deleteSample(db, "user-a", "b1")).toBe(false);
    expect(rows).toHaveLength(2);
    expect(await deleteSample(db, "user-a", "a1")).toBe(true);
    expect(rows.map((item) => item.id)).toEqual(["b1"]);
  });

  it("caps the number of samples a user can keep", async () => {
    const { db, rows } = database(Array.from({ length: MAX_SAMPLES_PER_USER }, (_, index) => row(`a${index}`, "user-a")));
    expect(await addSample(db, "user-a", { text: text(140), register: "formal", attestedOwn: true })).toMatchObject({ ok: false, status: 409 });
    expect(rows).toHaveLength(MAX_SAMPLES_PER_USER);
    expect(await addSample(db, "user-b", { text: text(140), register: "formal", attestedOwn: true })).toMatchObject({ ok: true });
  });

  it("binds every query to the user id", async () => {
    const { db, queries } = database([row("a1", "user-a")]);
    await listSamples(db, "user-a"); await loadSamples(db, "user-a"); await deleteSample(db, "user-a", "a1"); await addSample(db, "user-a", { text: text(140), register: "formal", attestedOwn: true });
    for (const { query, values } of queries) { expect(query).toMatch(/user_id/); expect(values).toContain("user-a"); }
  });

  it("reports which of the user's sessions already have text on the server", async () => {
    const { db } = database([], [{ id: "s1", user_id: "user-a", final_document: "Text." }, { id: "s2", user_id: "user-a", final_document: null }, { id: "s3", user_id: "user-b", final_document: "Text." }]);
    expect(await sessionIdsWithText(db, "user-a")).toEqual(["s1"]);
  });
});

describe("when the rhetorical summary is rewritten", () => {
  const previous = (sourceWordCount: number, rhetoricalPatterns = 60) => ({ sourceWordCount, confidence: { statistics: 60, rhetoricalPatterns, exemplars: 60, overall: 60 } });

  it("rewrites it when there is no earlier fingerprint or no synthesized summary", () => {
    expect(corpusGrewMeaningfully(undefined, 300)).toBe(true);
    expect(corpusGrewMeaningfully(previous(900, 0), 900)).toBe(true);
  });

  it("rewrites it when the corpus grew by a quarter or by 200 words", () => {
    expect(corpusGrewMeaningfully(previous(400), 500)).toBe(true);
    expect(corpusGrewMeaningfully(previous(2_000), 2_200)).toBe(true);
  });

  it("keeps the earlier summary when the corpus barely changed or shrank", () => {
    expect(corpusGrewMeaningfully(previous(400), 480)).toBe(false);
    expect(corpusGrewMeaningfully(previous(2_000), 2_150)).toBe(false);
    expect(corpusGrewMeaningfully(previous(900), 700)).toBe(false);
  });
});
