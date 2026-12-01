import type { WriterProfile } from "../editor/eventTypes";
import { getLatestProfile, saveProfile } from "./indexedDb";

const isProfile = (value: unknown): value is WriterProfile => Boolean(value && typeof value === "object" && typeof (value as WriterProfile).version === "number" && typeof (value as WriterProfile).confidence === "object");

/**
 * The Writer Profile for the signed-in user. The browser that ran calibration
 * has it in IndexedDB. Any other browser fetches the active profile from the
 * server and keeps a local copy, so the profile follows the account.
 */
export async function loadActiveProfile(): Promise<WriterProfile | undefined> {
  const local = await getLatestProfile().catch(() => undefined);
  if (local) return local;
  try {
    const response = await fetch("/api/profile");
    if (!response.ok) return undefined;
    const body = await response.json() as { profile?: unknown };
    if (!isProfile(body.profile)) return undefined;
    // A browser that cannot store the copy can still use the profile for this visit.
    await saveProfile(body.profile).catch(() => undefined);
    return body.profile;
  } catch { return undefined; }
}
