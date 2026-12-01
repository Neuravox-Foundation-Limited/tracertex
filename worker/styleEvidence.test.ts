import { describe, expect, it } from "vitest";
import type { StyleFingerprint } from "../src/editor/eventTypes";
import { EVIDENCE_VERSION } from "../src/profile/styleFingerprint";
import { addSample, corpusGrewMeaningfully, deleteSample, listSamples, loadSamples, MAX_SAMPLES_PER_USER, MAX_SAMPLE_CHARACTERS, MAX_SPOKEN_CHARACTERS, MIN_SPOKEN_WORDS, sessionIdsWithText, validateSample, withCurrentEvidence, type EvidenceDatabase } from "./styleEvidence";

const text = (words: number) => Array.from({ length: words }, (_, index) => `word${index}`).join(" ");

interface Row { id: string; user_id: string; register: string; kind?: string; text: string; word_count: number; created_at: string }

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
        if (query.startsWith("INSERT")) rows.push({ id: String(values[0]), user_id: String(values[1]), register: String(values[2]), kind: String(values[3]), text: String(values[4]), word_count: Number(values[5]), created_at: String(values[6]) });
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
    expect(result).toEqual({ ok: true, sample: { id: "sample-1", register: "informal", kind: "written", wordCount: 140, createdAt: "2026-02-01T00:00:00.000Z" } });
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
    expect(Object.keys(listed[0]!).sort()).toEqual(["createdAt", "id", "kind", "register", "wordCount"]);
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

describe("spoken and edited samples", () => {
  it("accepts a transcript of at least 300 words and stores it as spoken with the informal register", async () => {
    expect(MIN_SPOKEN_WORDS).toBe(300);
    expect(validateSample({ text: text(299), register: "spoken", attestedOwn: true })).toMatchObject({ ok: false, status: 400, error: "A transcript needs at least 300 words." });
    expect(validateSample({ text: text(300), register: "spoken", attestedOwn: true })).toMatchObject({ ok: true, register: "informal", kind: "spoken" });
    expect(validateSample({ text: text(300), register: "informal", kind: "spoken", attestedOwn: true })).toMatchObject({ ok: true, register: "informal", kind: "spoken" });
    const { db, rows } = database();
    const result = await addSample(db, "user-a", { text: text(320), register: "spoken", attestedOwn: true }, "2026-03-01T00:00:00.000Z", "talk-1");
    expect(result).toEqual({ ok: true, sample: { id: "talk-1", register: "informal", kind: "spoken", wordCount: 320, createdAt: "2026-03-01T00:00:00.000Z" } });
    expect(rows[0]).toMatchObject({ user_id: "user-a", register: "informal", kind: "spoken" });
  });

  it("asks for the statement that the transcript is the user's own speech", () => {
    expect(validateSample({ text: text(400), register: "spoken" })).toMatchObject({ ok: false, status: 400, error: "Confirm that this is a transcript of your own speech." });
  });

  it("allows a long transcript and still caps written text at 20,000 characters", () => {
    const long = "word ".repeat(30_000);
    expect(long.length).toBeGreaterThan(MAX_SAMPLE_CHARACTERS);
    expect(validateSample({ text: long, register: "spoken", attestedOwn: true })).toMatchObject({ ok: true, kind: "spoken" });
    expect(validateSample({ text: long, register: "formal", attestedOwn: true })).toMatchObject({ ok: false, status: 413 });
    expect(validateSample({ text: "word ".repeat(MAX_SPOKEN_CHARACTERS / 4), register: "spoken", attestedOwn: true })).toMatchObject({ ok: false, status: 413 });
  });

  it("accepts edited speech with a formal or informal register and the written minimum", () => {
    expect(validateSample({ text: text(100), register: "formal", kind: "edited", attestedOwn: true })).toMatchObject({ ok: true, register: "formal", kind: "edited" });
    expect(validateSample({ text: text(99), register: "formal", kind: "edited", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), kind: "edited", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "formal", kind: "sung", attestedOwn: true })).toMatchObject({ ok: false, status: 400 });
    expect(validateSample({ text: text(150), register: "formal", attestedOwn: true })).toMatchObject({ ok: true, kind: "written" });
  });

  it("returns the kind when listing and loading, and reads a row stored before kinds existed as written", async () => {
    const { db, queries } = database([{ ...row("old", "user-a", "2026-01-01T00:00:00.000Z") }, { ...row("talk", "user-a", "2026-01-02T00:00:00.000Z"), register: "informal", kind: "spoken" }, { ...row("other", "user-b"), kind: "spoken" }]);
    expect((await listSamples(db, "user-a")).map((item) => [item.id, item.kind])).toEqual([["talk", "spoken"], ["old", "written"]]);
    expect((await loadSamples(db, "user-a")).map((item) => [item.id, item.kind])).toEqual([["talk", "spoken"], ["old", "written"]]);
    for (const { query, values } of queries) { expect(query).toContain("user_id = ?"); expect(values).toEqual(["user-a"]); }
  });
});

describe("fingerprints stored under older rules", () => {
  const prose = "The council agreed the budget in March after a long review of the options, and the first payments followed within a month of that decision. ".repeat(6).trim();
  const sessions = [{ id: "s1", user_id: "user-a", final_document: prose }];
  const stored = (evidenceVersion?: number) => ({ version: 3, statistics: { evidenceVersion, rhythm: { sentenceCount: 99 } }, representativeExcerpts: [], thinkingProfile: { sampleIds: ["talk"], sourceWordCount: 400, createdAt: "2026-03-01", observations: [{ aspect: "words", observation: "Says plainly often.", count: 4 }] } }) as unknown as StyleFingerprint;
  /** Sessions come back in the column shape the loader reads. */
  function evidenceDatabase() {
    const { db } = database([], sessions);
    const prepare = db.prepare.bind(db);
    return { prepare: (query: string) => { const statement = prepare(query); const all = statement.all.bind(statement); statement.all = (async <T>() => { const result = await all<{ id: string; final_document: string }>(); return { results: (query.includes("FROM sessions") ? result.results.map((item) => ({ id: item.id, prompt_id: "p", prompt: "Prompt", task_type: "explanation", started_at: "2026-01-01", completed_at: "2026-01-02", final_document: item.final_document, style_eligible: 1 })) : result.results) as T[] }; }) as typeof statement.all; return statement; } } as EvidenceDatabase;
  }

  it("rebuilds the text-derived statistics in memory and keeps the thinking profile", async () => {
    const refreshed = await withCurrentEvidence(evidenceDatabase(), "user-a", stored());
    expect(refreshed.statistics.evidenceVersion).toBe(EVIDENCE_VERSION);
    expect(refreshed.statistics.rhythm!.sentenceCount).toBe(6);
    expect(refreshed.statistics.evidenceWords).toMatchObject({ writtenFormal: 150, spoken: 0 });
    expect(refreshed.representativeExcerpts.length).toBeGreaterThan(0);
    expect(refreshed.thinkingProfile?.sampleIds).toEqual(["talk"]);
    expect(refreshed.version).toBe(3);
  });

  it("leaves a current fingerprint alone, and one with no evidence on the server", async () => {
    const current = stored(EVIDENCE_VERSION);
    expect(await withCurrentEvidence(evidenceDatabase(), "user-a", current)).toBe(current);
    const old = stored();
    expect(await withCurrentEvidence(evidenceDatabase(), "user-nobody", old)).toBe(old);
  });
});

describe("before migration 0005 is applied", () => {
  /** A database whose writing_samples table has no kind column yet. */
  function oldSchema() {
    const rows: Array<Record<string, unknown>> = [{ id: "s1", user_id: "user-a", register: "formal", text: "kept", word_count: 120, created_at: "2026-12-01" }];
    const queries: string[] = [];
    const statement = (query: string, values: unknown[] = []) => ({
      bind: (...bound: unknown[]) => statement(query, bound),
      first: async <T>() => (/COUNT\(\*\)/.test(query) ? { total: rows.length } : null) as T | null,
      all: async <T>() => { queries.push(query); if (/\bkind\b/.test(query)) throw new Error("D1_ERROR: no such column: kind: SQLITE_ERROR"); return { results: rows.filter((row) => row.user_id === values[0]) as T[] }; },
      run: async () => { queries.push(query); if (/\bkind\b/.test(query)) throw new Error("D1_ERROR: table writing_samples has no column named kind: SQLITE_ERROR"); rows.push({ id: values[0], user_id: values[1], register: values[2] }); return {}; },
    });
    return { db: { prepare: (query: string) => statement(query) } as unknown as EvidenceDatabase, queries, rows };
  }
  const prose = Array.from({ length: 30 }, (_, index) => `Sentence ${index + 1} has six plain words.`).join(" ");

  it("still lists and loads existing samples, as written", async () => {
    const { db } = oldSchema();
    expect(await listSamples(db, "user-a")).toEqual([{ id: "s1", register: "formal", kind: "written", wordCount: 120, createdAt: "2026-12-01" }]);
    expect(await loadSamples(db, "user-a")).toEqual([{ id: "s1", register: "formal", kind: "written", text: "kept", createdAt: "2026-12-01" }]);
    expect(await listSamples(db, "user-b")).toEqual([]);
  });

  it("still saves a written sample, and asks the user to wait for a spoken one", async () => {
    const { db, rows } = oldSchema();
    expect(await addSample(db, "user-a", { text: prose, register: "formal", attestedOwn: true })).toMatchObject({ ok: true, sample: { kind: "written" } });
    expect(rows).toHaveLength(2);
    const spoken = await addSample(db, "user-a", { text: `${prose} ${prose}`, register: "spoken", attestedOwn: true });
    expect(spoken).toMatchObject({ ok: false, status: 409 });
    expect(rows).toHaveLength(2);
  });

  it("does not hide any other database error", async () => {
    const failing = { prepare: () => ({ bind: () => ({ all: async () => { throw new Error("D1_ERROR: database is locked"); } }) }) } as unknown as EvidenceDatabase;
    await expect(listSamples(failing, "user-a")).rejects.toThrow("database is locked");
  });
});
