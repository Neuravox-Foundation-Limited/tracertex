import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WriterProfile } from "../editor/eventTypes";
import { loadActiveProfile } from "./activeProfile";
import { getLatestProfile, saveProfile, setActiveLocalUser } from "./indexedDb";

const profile = { id: "profile-1", userId: "user-a", version: 3, createdAt: "2026-01-01", updatedAt: "2026-01-02", sampleSessions: 4, sampleWords: 600, sampleEvents: 900, confidence: { overall: 41, interaction: 40, linguistic: 42, composition: 41, explanation: "Measured" } } as unknown as WriterProfile;
const respond = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

// Defect 1: the profile lived only in the browser that ran calibration.
describe("active profile follows the account, not the browser", () => {
  beforeEach(async () => {
    await new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase("tracertext"); request.onsuccess = () => resolve(); request.onerror = () => resolve() });
    await setActiveLocalUser("user-a");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("fetches the server's active profile when this browser has none, and keeps a local copy", async () => {
    const fetchMock = respond(200, { profile });
    vi.stubGlobal("fetch", fetchMock);
    expect(await getLatestProfile()).toBeUndefined();
    const loaded = await loadActiveProfile();
    expect(loaded?.version).toBe(3);
    expect(fetchMock).toHaveBeenCalledWith("/api/profile");
    expect((await getLatestProfile())?.version).toBe(3);
  });

  it("uses the local profile without asking the server", async () => {
    await saveProfile(profile);
    const fetchMock = respond(200, { profile: { ...profile, version: 9 } });
    vi.stubGlobal("fetch", fetchMock);
    expect((await loadActiveProfile())?.version).toBe(3);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns nothing when the server has no active profile or is unreachable", async () => {
    vi.stubGlobal("fetch", respond(404, { error: "No active Writer Profile." }));
    expect(await loadActiveProfile()).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await loadActiveProfile()).toBeUndefined();
  });
});
