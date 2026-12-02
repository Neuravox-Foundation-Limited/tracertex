import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WritingEvent, WritingSession } from "../editor/eventTypes";
import { saveSession, setActiveLocalUser } from "../storage/indexedDb";
import { backfillRevisionPairs } from "./backfillRevisions";

/** A recorded session in which the writer replaced one phrase. */
function revised(id: string, overrides: Partial<WritingSession> = {}): WritingSession {
  const start = "The plan for the harbour was good.";
  const events: WritingEvent[] = [
    ...[...start].map((char, index): WritingEvent => ({ id: `${id}-i${index}`, sessionId: id, sequence: index + 1, timestamp: (index + 1) * 100, type: "insert", position: index, text: char, source: "keyboard" })),
    { id: `${id}-r`, sessionId: id, sequence: 100, timestamp: 20_000, type: "replace", position: start.indexOf("good"), removedText: "good", insertedText: "sound enough", source: "keyboard" },
  ];
  return { id, promptId: "explain-familiar", prompt: "Prompt", taskType: "explanation", startedAt: "2026-01-01T10:00:00.000Z", completedAt: "2026-01-01T10:20:00.000Z", startingDocument: "", finalDocument: "The plan for the harbour was sound enough.", events, metrics: {} as WritingSession["metrics"], styleEligible: true, ...overrides };
}

function server(sessions: string[], status = 201, code?: string) {
  const uploads: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/revision-pairs" && (init?.method ?? "GET") === "GET") return new Response(JSON.stringify({ sessions }), { status: 200 });
    uploads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify(code ? { code } : { stored: 1 }), { status });
  }));
  return uploads;
}

describe("backfill of revision pairs from sessions held in this browser", () => {
  beforeEach(async () => {
    await new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase("tracertext"); request.onsuccess = () => resolve(); request.onerror = () => resolve() });
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    await setActiveLocalUser("user-a");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("derives and uploads the pairs of each genuine session the server has none for", async () => {
    await saveSession(revised("a")); await saveSession(revised("b", { taskType: "personal", promptId: "personal-yesterday" })); await saveSession(revised("dev", { promptId: "dev-sample" })); await saveSession(revised("off", { styleEligible: false }));
    const uploads = server(["b"]);
    const result = await backfillRevisionPairs();
    expect(result).toMatchObject({ checked: true, uploaded: 1, pairs: 1 });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ sessionId: "a", kind: "calibration", register: "formal" });
    expect((uploads[0]!.pairs as Array<Record<string, unknown>>)[0]).toMatchObject({ before: "The plan for the harbour was good.", after: "The plan for the harbour was sound enough." });
  });

  it("runs once, and again only when a new session appears", async () => {
    await saveSession(revised("a"));
    const uploads = server([]);
    await backfillRevisionPairs();
    expect((await backfillRevisionPairs()).checked).toBe(false);
    expect(uploads).toHaveLength(1);
    await saveSession(revised("c"));
    server(["a"]);
    expect(await backfillRevisionPairs()).toMatchObject({ checked: true, uploaded: 1 });
  });

  it("tries again next time when the server cannot store pairs yet or an upload fails", async () => {
    await saveSession(revised("a"));
    server([], 503, "MIGRATION_PENDING");
    expect(await backfillRevisionPairs()).toMatchObject({ checked: true, uploaded: 0 });
    const uploads = server([]);
    expect(await backfillRevisionPairs()).toMatchObject({ checked: true, uploaded: 1 });
    expect(uploads).toHaveLength(1);
  });

  it("does nothing when this browser holds no recorded events", async () => {
    await saveSession(revised("a", { events: [] }));
    const uploads = server([]);
    expect(await backfillRevisionPairs()).toMatchObject({ checked: false, uploaded: 0 });
    expect(uploads).toHaveLength(0);
  });
});
