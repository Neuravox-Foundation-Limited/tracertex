import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WritingSession } from "../editor/eventTypes";
import { backfillSessions, isBackfillEligible } from "./backfill";
import { saveSession, setActiveLocalUser } from "./indexedDb";

const session = (id: string, overrides: Partial<WritingSession> = {}): WritingSession => ({ id, promptId: "explain-familiar", prompt: "Prompt", taskType: "explanation", startedAt: "2026-01-01T10:00:00.000Z", completedAt: "2026-01-01T10:20:00.000Z", startingDocument: "", finalDocument: `Invented calibration text for ${id}. It has two plain sentences.`, events: [], metrics: {} as WritingSession["metrics"], styleEligible: true, ...overrides });

/** A server that already holds the listed session ids. Records every request it receives. */
function server(ids: string[], options: { failUpload?: boolean } = {}) {
  const calls: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [];
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ path, method, body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined });
    if (path === "/api/sessions/ids") return new Response(JSON.stringify({ ids }), { status: 200 });
    if (path === "/api/sessions") return new Response("{}", { status: options.failUpload ? 500 : 201 });
    return new Response("{}", { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, uploads: () => calls.filter((call) => call.path === "/api/sessions").map((call) => call.body?.id), rebuilds: () => calls.filter((call) => call.path === "/api/fingerprint/rebuild").length };
}

describe("backfill of calibration sessions held only in this browser", () => {
  beforeEach(async () => {
    await new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase("tracertext"); request.onsuccess = () => resolve(); request.onerror = () => resolve() });
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    await setActiveLocalUser("user-a");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("accepts only completed genuine calibration sessions with text", () => {
    expect(isBackfillEligible(session("ok"))).toBe(true);
    expect(isBackfillEligible(session("legacy", { styleEligible: undefined }))).toBe(true);
    expect(isBackfillEligible(session("dev", { promptId: "dev-sample", taskType: "personal", styleEligible: undefined }))).toBe(false);
    expect(isBackfillEligible(session("ineligible", { styleEligible: false }))).toBe(false);
    expect(isBackfillEligible(session("empty", { finalDocument: "   " }))).toBe(false);
    expect(isBackfillEligible(session("open", { completedAt: "" }))).toBe(false);
    expect(isBackfillEligible(session("unknown-prompt", { promptId: "imported-elsewhere" }))).toBe(false);
  });

  it("uploads only the eligible sessions the server lacks, then rebuilds the fingerprint", async () => {
    for (const item of [session("on-server"), session("missing-a"), session("missing-b", { promptId: "argument-simple", taskType: "argument" }), session("dev", { promptId: "dev-sample" }), session("ineligible", { styleEligible: false })]) await saveSession(item);
    const api = server(["on-server"]);
    const result = await backfillSessions();
    expect(result).toEqual({ checked: true, uploaded: 2, rebuilt: true });
    expect(api.uploads().sort()).toEqual(["missing-a", "missing-b"]);
    expect(api.rebuilds()).toBe(1);
    // The upload carries the final text and no keystroke events.
    const upload = api.calls.find((call) => call.path === "/api/sessions")!.body!;
    expect(upload.finalDocument).toContain("Invented calibration text");
    expect(upload.events).toBeUndefined();
  });

  it("does not rebuild when the server already has everything", async () => {
    await saveSession(session("on-server"));
    const api = server(["on-server"]);
    expect(await backfillSessions()).toEqual({ checked: true, uploaded: 0, rebuilt: false });
    expect(api.uploads()).toEqual([]);
    expect(api.rebuilds()).toBe(0);
  });

  it("runs once, and again only when a new eligible session appears", async () => {
    await saveSession(session("first"));
    const api = server([]);
    expect((await backfillSessions()).uploaded).toBe(1);
    expect(await backfillSessions()).toEqual({ checked: false, uploaded: 0, rebuilt: false });
    expect(api.calls.filter((call) => call.path === "/api/sessions/ids")).toHaveLength(1);
    await saveSession(session("second"));
    const later = server(["first"]);
    expect((await backfillSessions()).uploaded).toBe(1);
    expect(later.uploads()).toEqual(["second"]);
  });

  it("tries again next time when an upload fails", async () => {
    await saveSession(session("first"));
    server([], { failUpload: true });
    expect(await backfillSessions()).toEqual({ checked: true, uploaded: 0, rebuilt: false });
    const retry = server([]);
    expect((await backfillSessions()).uploaded).toBe(1);
    expect(retry.uploads()).toEqual(["first"]);
  });

  it("does nothing when this browser has no eligible sessions", async () => {
    await saveSession(session("dev", { promptId: "dev-sample" }));
    const api = server([]);
    expect(await backfillSessions()).toEqual({ checked: false, uploaded: 0, rebuilt: false });
    expect(api.calls).toEqual([]);
  });
});
