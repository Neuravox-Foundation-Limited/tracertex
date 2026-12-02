import { isBackfillEligible } from "../storage/backfill";
import { getActiveLocalUserId, getSessions } from "../storage/indexedDb";
import { registerOfTask } from "../profile/styleFingerprint";
import { deriveRevisionPairs, uploadRevisionPairs } from "./revisionPairs";

/**
 * Recorded editing events live only in the browser that recorded them. This
 * derives the revision pairs of each genuine calibration session still held
 * here and uploads them once, so the writer's revisions can teach style.
 */

const storageKey = (userId: string) => `tracertext:revision-backfill:${userId}`;
const remembered = (userId: string): string | undefined => { try { return localStorage.getItem(storageKey(userId)) ?? undefined; } catch { return undefined; } };
const remember = (userId: string, signature: string) => { try { localStorage.setItem(storageKey(userId), signature); } catch { /* A browser without storage checks again next time. */ } };

export interface RevisionBackfillResult { checked: boolean; sessions: number; uploaded: number; pairs: number }

/**
 * Runs at most once for a given set of local sessions. A session the server
 * already has pairs for is skipped. If the server cannot store pairs yet, or
 * an upload fails, nothing is remembered and the next load tries again.
 */
export async function backfillRevisionPairs(): Promise<RevisionBackfillResult> {
  const nothing: RevisionBackfillResult = { checked: false, sessions: 0, uploaded: 0, pairs: 0 };
  let userId: string;
  try { userId = getActiveLocalUserId(); } catch { return nothing; }
  const eligible = (await getSessions().catch(() => [])).filter((session) => isBackfillEligible(session) && session.events.length > 0);
  const signature = eligible.map((session) => session.id).sort().join(",");
  if (!eligible.length || remembered(userId) === signature) return nothing;
  try {
    const response = await fetch("/api/revision-pairs");
    if (!response.ok) return nothing;
    const body = await response.json() as { sessions?: unknown };
    const onServer = new Set(Array.isArray(body.sessions) ? body.sessions.filter((id): id is string => typeof id === "string") : []);
    let uploaded = 0; let pairs = 0; let complete = true;
    // One session at a time: each upload may cost the server one model call.
    for (const session of eligible.filter((item) => !onServer.has(item.id))) {
      const derived = deriveRevisionPairs(session);
      const outcome = await uploadRevisionPairs({ sessionId: session.id, kind: "calibration", register: registerOfTask(session.taskType), pairs: derived });
      if (outcome === "stored") { uploaded += 1; pairs += derived.length; }
      else if (outcome !== "nothing") { complete = false; break; }
    }
    if (complete) remember(userId, signature);
    return { checked: true, sessions: eligible.length, uploaded, pairs };
  } catch { return nothing; }
}
