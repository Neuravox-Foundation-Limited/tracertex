import type { EvidenceRegister, RevisionKind, RevisionPair, StylePreference } from "../src/editor/eventTypes";
import type { EvidenceDatabase } from "./styleEvidence";

/**
 * Where revision pairs and the preferences inferred from them are kept. Every
 * query is scoped by the signed-in user's id. Pair text and preference
 * statements stay on the server and are never written to a log.
 *
 * Every function works before migration 0007 is applied. A missing table reads
 * as nothing stored, and a save reports that it is pending.
 */

/** True for the error D1 raises when migration 0007 has not been applied yet. */
const missingTable = (error: unknown): boolean => error instanceof Error && /no such table: (?:revision_pairs|style_preferences)/i.test(error.message);

export const MAX_PAIRS_PER_UPLOAD = 80;
export const MAX_SENTENCE_CHARACTERS = 600;
export const MAX_CHANGE_CHARACTERS = 300;
export const MAX_SESSION_ID_CHARACTERS = 120;
const KINDS: RevisionKind[] = ["calibration", "speak_edit", "post_edit"];

export interface RevisionUploadPair { before: string; after: string; removed: string; inserted: string; at: number }
export interface RevisionUpload { sessionId: string; kind: RevisionKind; register: EvidenceRegister; pairs: RevisionUploadPair[] }
export type RevisionValidation = { ok: true; upload: RevisionUpload; dropped: number } | { ok: false; status: number; error: string };

const text = (value: unknown, maximum: number, allowEmpty: boolean): string | undefined => typeof value === "string" && value.length <= maximum && (allowEmpty || value.trim().length > 0) ? value : undefined;

/** One pair from an upload, or undefined when it breaks a limit. */
function validPair(value: unknown): RevisionUploadPair | undefined {
  if (!value || typeof value !== "object") return undefined;
  const entry = value as Record<string, unknown>;
  const before = text(entry.before, MAX_SENTENCE_CHARACTERS, false); const after = text(entry.after, MAX_SENTENCE_CHARACTERS, false);
  const removed = text(entry.removed, MAX_CHANGE_CHARACTERS, true); const inserted = text(entry.inserted, MAX_CHANGE_CHARACTERS, true);
  if (before === undefined || after === undefined || removed === undefined || inserted === undefined || before === after) return undefined;
  if (typeof entry.at !== "number" || !Number.isFinite(entry.at) || entry.at < 0) return undefined;
  return { before, after, removed, inserted, at: Math.round(entry.at) };
}

/**
 * Checks an upload. A wrong envelope is refused. A pair that breaks a limit is
 * dropped on its own, and the upload is refused only when no pair is left.
 */
export function validateRevisionUpload(body: Record<string, unknown>): RevisionValidation {
  const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  if (!sessionId || sessionId.length > MAX_SESSION_ID_CHARACTERS) return { ok: false, status: 400, error: "A session id is required." };
  if (!KINDS.includes(body.kind as RevisionKind)) return { ok: false, status: 400, error: "Unsupported revision kind." };
  if (body.register !== "formal" && body.register !== "informal") return { ok: false, status: 400, error: "Choose formal or informal." };
  if (!Array.isArray(body.pairs)) return { ok: false, status: 400, error: "Revision pairs are required." };
  if (body.pairs.length > MAX_PAIRS_PER_UPLOAD) return { ok: false, status: 400, error: `An upload can hold at most ${MAX_PAIRS_PER_UPLOAD} revision pairs.` };
  const pairs = body.pairs.map(validPair).filter((pair): pair is RevisionUploadPair => pair !== undefined);
  if (!pairs.length) return { ok: false, status: 400, error: "No usable revision pairs." };
  return { ok: true, upload: { sessionId, kind: body.kind as RevisionKind, register: body.register, pairs }, dropped: body.pairs.length - pairs.length };
}

/** Whether the tables from migration 0007 exist. Inference costs a model call, so it is not started when there is nowhere to store its result. */
export async function revisionTablesReady(db: EvidenceDatabase): Promise<boolean> {
  try { await db.prepare("SELECT id FROM revision_pairs LIMIT 1").bind().first<{ id: string }>(); await db.prepare("SELECT user_id FROM style_preferences LIMIT 1").bind().first<{ user_id: string }>(); return true; }
  catch (error) { if (missingTable(error)) return false; throw error; }
}

export type SaveRevisionResult = { pending: false; stored: number } | { pending: true };

/**
 * Stores one session's pairs. Saving the same session again replaces what was
 * stored for it, so a repeated upload never doubles a revision.
 */
export async function saveRevisionPairs(db: EvidenceDatabase, userId: string, upload: RevisionUpload, now = new Date().toISOString()): Promise<SaveRevisionResult> {
  try {
    await db.prepare("DELETE FROM revision_pairs WHERE user_id = ? AND session_id = ?").bind(userId, upload.sessionId).run();
    for (const [index, pair] of upload.pairs.entries()) {
      await db.prepare("INSERT INTO revision_pairs (id, user_id, session_id, kind, register, before_text, after_text, removed, inserted, at_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(`${userId}:${upload.sessionId}:${index}`, userId, upload.sessionId, upload.kind, upload.register, pair.before, pair.after, pair.removed, pair.inserted, pair.at, now).run();
    }
    return { pending: false, stored: upload.pairs.length };
  } catch (error) { if (missingTable(error)) return { pending: true }; throw error; }
}

interface PairRow { id: string; session_id: string; kind: RevisionKind; register: EvidenceRegister; before_text: string; after_text: string; removed: string; inserted: string; at_ms: number; created_at: string }

/** The user's pairs, newest first. Empty when the table does not exist yet. */
export async function loadRevisionPairs(db: EvidenceDatabase, userId: string, limit = 500): Promise<RevisionPair[]> {
  try {
    const rows = await db.prepare("SELECT id, session_id, kind, register, before_text, after_text, removed, inserted, at_ms, created_at FROM revision_pairs WHERE user_id = ? ORDER BY created_at DESC, id LIMIT ?").bind(userId, Math.max(1, Math.round(limit))).all<PairRow>();
    const prefix = `${userId}:`;
    return rows.results.map((row) => ({ id: row.id.startsWith(prefix) ? row.id.slice(prefix.length) : row.id, sessionId: row.session_id, kind: row.kind, register: row.register, before: row.before_text, after: row.after_text, removed: row.removed, inserted: row.inserted, at: row.at_ms, createdAt: row.created_at }));
  } catch (error) { if (missingTable(error)) return []; throw error; }
}

const isPreference = (value: unknown): value is StylePreference => Boolean(value) && typeof value === "object" && typeof (value as StylePreference).statement === "string" && Number.isFinite((value as StylePreference).count) && Number.isFinite((value as StylePreference).postEdits);

/** The user's inferred preferences. Empty when none are stored or the table does not exist yet. */
export async function loadPreferences(db: EvidenceDatabase, userId: string): Promise<StylePreference[]> {
  try {
    const row = await db.prepare("SELECT preferences_json FROM style_preferences WHERE user_id = ?").bind(userId).first<{ preferences_json: string }>();
    if (!row) return [];
    try { const parsed: unknown = JSON.parse(row.preferences_json); return Array.isArray(parsed) ? parsed.filter(isPreference) : []; } catch { return []; }
  } catch (error) { if (missingTable(error)) return []; throw error; }
}

/** Replaces the user's preferences. Returns false when the table does not exist yet. */
export async function savePreferences(db: EvidenceDatabase, userId: string, preferences: StylePreference[], now = new Date().toISOString()): Promise<boolean> {
  try {
    await db.prepare("INSERT INTO style_preferences (user_id, preferences_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at").bind(userId, JSON.stringify(preferences), now).run();
    return true;
  } catch (error) { if (missingTable(error)) return false; throw error; }
}

export interface RevisionStatus { sessions: string[]; counts: Record<RevisionKind, number>; preferences: number }

/** Which sessions have pairs on the server, how many pairs of each kind, and how many preferences. Ids and numbers only. */
export async function revisionStatus(db: EvidenceDatabase, userId: string): Promise<RevisionStatus> {
  const counts: Record<RevisionKind, number> = { calibration: 0, speak_edit: 0, post_edit: 0 };
  let sessions: string[] = [];
  try {
    const rows = await db.prepare("SELECT session_id, kind, COUNT(*) AS total FROM revision_pairs WHERE user_id = ? GROUP BY session_id, kind ORDER BY session_id").bind(userId).all<{ session_id: string; kind: RevisionKind; total: number }>();
    for (const row of rows.results) if (row.kind in counts) counts[row.kind] += Number(row.total) || 0;
    sessions = [...new Set(rows.results.map((row) => row.session_id))];
  } catch (error) { if (!missingTable(error)) throw error; }
  return { sessions, counts, preferences: (await loadPreferences(db, userId)).length };
}
