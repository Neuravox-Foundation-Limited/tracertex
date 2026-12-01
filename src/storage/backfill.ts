import type { WritingSession } from "../editor/eventTypes";
import { calibrationPrompts, optionalCalibrationPrompts } from "../calibration/prompts";
import { getActiveLocalUserId, getSessions } from "./indexedDb";
import { syncSessionSummary } from "./sync";

/**
 * Calibration sessions completed before final text was synced exist only in
 * the browser that recorded them. This uploads their final text once, so the
 * server can teach from all of the writer's genuine writing.
 */

const TASK_TYPES = new Set(["personal", "explanation", "argument", "revision"]);
const CALIBRATION_PROMPT_IDS = new Set([...calibrationPrompts, ...optionalCalibrationPrompts].map((prompt) => prompt.id));

/**
 * The same rules a new session meets before it teaches style: a completed,
 * genuine calibration task with text, not marked ineligible. Development
 * sample sessions use the prompt id "dev-sample", which is not a calibration
 * prompt, so they never qualify.
 */
export function isBackfillEligible(session: WritingSession): boolean {
  return Boolean(session.completedAt) && TASK_TYPES.has(session.taskType) && CALIBRATION_PROMPT_IDS.has(session.promptId) && session.styleEligible !== false && session.finalDocument.trim().length > 0;
}

const storageKey = (userId: string) => `tracertext:backfill:${userId}`;
const remembered = (userId: string): string | undefined => { try { return localStorage.getItem(storageKey(userId)) ?? undefined; } catch { return undefined; } };
const remember = (userId: string, signature: string) => { try { localStorage.setItem(storageKey(userId), signature); } catch { /* A browser without storage checks again next time. */ } };

export interface BackfillResult { checked: boolean; uploaded: number; rebuilt: boolean }

/**
 * Runs at most once for a given set of local sessions. It runs again only
 * when a new eligible session appears in this browser.
 */
export async function backfillSessions(): Promise<BackfillResult> {
  const nothing: BackfillResult = { checked: false, uploaded: 0, rebuilt: false };
  let userId: string;
  try { userId = getActiveLocalUserId(); } catch { return nothing; }
  const eligible = (await getSessions().catch(() => [])).filter(isBackfillEligible);
  const signature = eligible.map((session) => session.id).sort().join(",");
  if (!eligible.length || remembered(userId) === signature) return nothing;
  try {
    const response = await fetch("/api/sessions/ids");
    if (!response.ok) return nothing;
    const body = await response.json() as { ids?: unknown };
    const onServer = new Set(Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string") : []);
    const missing = eligible.filter((session) => !onServer.has(session.id));
    const results = await Promise.all(missing.map((session) => syncSessionSummary(session)));
    const uploaded = results.filter((result) => result.synced).length;
    let rebuilt = false;
    if (uploaded) rebuilt = (await fetch("/api/fingerprint/rebuild", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).ok;
    // Remember only a complete pass, so a failed upload is tried again next time.
    if (uploaded === missing.length && (!uploaded || rebuilt)) remember(userId, signature);
    return { checked: true, uploaded, rebuilt };
  } catch { return nothing; }
}
