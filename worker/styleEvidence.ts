import type { AppUser, CalibrationTaskType, EvidenceKind, EvidenceRegister, StyleFingerprint, WriterProfile, WritingSample, WritingSession } from "../src/editor/eventTypes";
import { buildStyleFingerprint, needsEvidenceRefresh, refreshEvidence, selectExemplars } from "../src/profile/styleFingerprint";
import { classifyAiError, logAiFailure } from "./aiErrors";
import { loadActiveProfile } from "./profileApi";
import { currentChecklist } from "./styleChecklist";

/**
 * Style evidence held on the server: genuine calibration sessions and the
 * writing samples a user pastes in. Every query is scoped by the signed-in
 * user's id. Sample text is never logged.
 */

/** Just enough of D1 for these queries, so they can be tested without a database. */
interface Statement { bind(...values: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> }
export interface EvidenceDatabase { prepare(query: string): Statement }

export const MIN_SAMPLE_WORDS = 100;
/** A transcript needs more words than prose, since much of speech is filler and repetition. */
export const MIN_SPOKEN_WORDS = 300;
export const MAX_SAMPLE_CHARACTERS = 20_000;
/** Transcripts run long. */
export const MAX_SPOKEN_CHARACTERS = 200_000;
export const MAX_SAMPLES_PER_USER = 20;

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const isRegister = (value: unknown): value is EvidenceRegister => value === "formal" || value === "informal";

export interface SampleSummary { id: string; register: EvidenceRegister; kind: EvidenceKind; wordCount: number; createdAt: string }
export type SampleValidation = { ok: true; text: string; register: EvidenceRegister; kind: EvidenceKind } | { ok: false; status: number; error: string };

/** True for the error D1 raises when migration 0005 has not been applied yet. */
const missingKindColumn = (error: unknown): boolean => error instanceof Error && /no such column: kind|no column named kind/i.test(error.message);
const kindOf = (value: unknown): EvidenceKind => value === "spoken" || value === "edited" ? value : "written";

/**
 * A sample is accepted only with the user's statement that it is their own:
 * unassisted writing, or a transcript of their own speech. The form sends
 * register "spoken" for a transcript. It is stored as kind "spoken" with the
 * informal register. Kind "edited" is speech the user then edited into prose,
 * and it takes a formal or informal register like written text.
 */
export function validateSample(body: Record<string, unknown>): SampleValidation {
  const spoken = body.register === "spoken" || body.kind === "spoken";
  if (body.attestedOwn !== true) return { ok: false, status: 400, error: spoken ? "Confirm that this is a transcript of your own speech." : "Confirm that this is your own writing, written without AI." };
  if (body.kind !== undefined && body.kind !== "written" && body.kind !== "spoken" && body.kind !== "edited") return { ok: false, status: 400, error: "Choose written, spoken or edited." };
  if (!spoken && !isRegister(body.register)) return { ok: false, status: 400, error: "Choose formal, informal or spoken." };
  const text = typeof body.text === "string" ? body.text.replace(/\r\n?/g, "\n").trim() : "";
  const minimum = spoken ? MIN_SPOKEN_WORDS : MIN_SAMPLE_WORDS; const maximum = spoken ? MAX_SPOKEN_CHARACTERS : MAX_SAMPLE_CHARACTERS;
  if (wordCount(text) < minimum) return { ok: false, status: 400, error: `${spoken ? "A transcript" : "A sample"} needs at least ${minimum} words.` };
  if (text.length > maximum) return { ok: false, status: 413, error: `${spoken ? "A transcript" : "A sample"} can be at most ${maximum.toLocaleString("en")} characters.` };
  return spoken ? { ok: true, text, register: "informal", kind: "spoken" } : { ok: true, text, register: body.register as EvidenceRegister, kind: kindOf(body.kind) };
}

export async function listSamples(db: EvidenceDatabase, userId: string): Promise<SampleSummary[]> {
  const read = (columns: string) => db.prepare(`SELECT ${columns} FROM writing_samples WHERE user_id = ? ORDER BY created_at DESC`).bind(userId).all<{ id: string; register: EvidenceRegister; kind?: string; word_count: number; created_at: string }>();
  const rows = await read("id, register, kind, word_count, created_at").catch((error: unknown) => { if (!missingKindColumn(error)) throw error; return read("id, register, word_count, created_at"); });
  return rows.results.map((row) => ({ id: row.id, register: row.register, kind: kindOf(row.kind), wordCount: row.word_count, createdAt: row.created_at }));
}

export async function loadSamples(db: EvidenceDatabase, userId: string): Promise<WritingSample[]> {
  const read = (columns: string) => db.prepare(`SELECT ${columns} FROM writing_samples WHERE user_id = ? ORDER BY created_at DESC`).bind(userId).all<{ id: string; register: EvidenceRegister; kind?: string; text: string; created_at: string }>();
  const rows = await read("id, register, kind, text, created_at").catch((error: unknown) => { if (!missingKindColumn(error)) throw error; return read("id, register, text, created_at"); });
  return rows.results.map((row) => ({ id: row.id, register: row.register, kind: kindOf(row.kind), text: row.text, createdAt: row.created_at }));
}

export type AddSampleResult = { ok: true; sample: SampleSummary } | { ok: false; status: number; error: string };

export async function addSample(db: EvidenceDatabase, userId: string, body: Record<string, unknown>, now = new Date().toISOString(), id: string = crypto.randomUUID()): Promise<AddSampleResult> {
  const valid = validateSample(body);
  if (!valid.ok) return valid;
  const existing = await db.prepare("SELECT COUNT(*) AS total FROM writing_samples WHERE user_id = ?").bind(userId).first<{ total: number }>();
  if ((existing?.total ?? 0) >= MAX_SAMPLES_PER_USER) return { ok: false, status: 409, error: `You can keep up to ${MAX_SAMPLES_PER_USER} samples. Delete one to add another.` };
  const words = wordCount(valid.text);
  try {
    await db.prepare("INSERT INTO writing_samples (id, user_id, register, kind, text, word_count, attested_own, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)").bind(id, userId, valid.register, valid.kind, valid.text, words, now).run();
  } catch (error) {
    // The kind column arrives with migration 0005. Until it is applied, written samples are stored as before and other kinds have to wait.
    if (!missingKindColumn(error)) throw error;
    if (valid.kind !== "written") return { ok: false, status: 409, error: "Spoken transcripts cannot be saved yet. Please try again later." };
    await db.prepare("INSERT INTO writing_samples (id, user_id, register, text, word_count, attested_own, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)").bind(id, userId, valid.register, valid.text, words, now).run();
  }
  return { ok: true, sample: { id, register: valid.register, kind: valid.kind, wordCount: words, createdAt: now } };
}

/** Deletes the sample only if it belongs to this user. Returns whether a row was removed. */
export async function deleteSample(db: EvidenceDatabase, userId: string, id: string): Promise<boolean> {
  const owned = await db.prepare("SELECT id FROM writing_samples WHERE id = ? AND user_id = ?").bind(id, userId).first<{ id: string }>();
  if (!owned) return false;
  await db.prepare("DELETE FROM writing_samples WHERE id = ? AND user_id = ?").bind(id, userId).run();
  return true;
}

/** Ids of this user's sessions whose final text is already on the server. */
export async function sessionIdsWithText(db: EvidenceDatabase, userId: string): Promise<string[]> {
  const rows = await db.prepare("SELECT id FROM sessions WHERE user_id = ? AND final_document IS NOT NULL AND length(final_document) > 0").bind(userId).all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

/** Genuine, style-eligible calibration writing only. */
export async function loadEligibleSessions(db: EvidenceDatabase, userId: string): Promise<WritingSession[]> {
  const rows = await db.prepare("SELECT id, prompt_id, prompt, task_type, started_at, completed_at, final_document, style_eligible FROM sessions WHERE user_id = ? AND style_eligible = 1 AND final_document IS NOT NULL AND length(final_document) > 0 ORDER BY completed_at DESC").bind(userId).all<{ id: string; prompt_id: string; prompt: string; task_type: CalibrationTaskType; started_at: string; completed_at: string; final_document: string; style_eligible: number }>();
  return rows.results.map((row) => ({ id: row.id, userId, promptId: row.prompt_id, prompt: row.prompt, taskType: row.task_type, startedAt: row.started_at, completedAt: row.completed_at, startingDocument: "", finalDocument: row.final_document, events: [], metrics: { durationMs: 0, totalCharactersInserted: 0, totalCharactersDeleted: 0, finalCharacterCount: row.final_document.length, finalWordCount: wordCount(row.final_document), meanInterInputIntervalMs: 0, medianInterInputIntervalMs: 0, meanBurstLength: 0, medianBurstLength: 0, meanPauseMs: 0, medianPauseMs: 0, pauseDistribution: [], pauseContexts: { insideWord: 0, betweenWords: 0, afterComma: 0, afterPunctuation: 0, sentenceBoundary: 0, paragraphBoundary: 0 }, deletionRate: 0, replacementRate: 0, cursorReturnCount: 0, selectionCount: 0, undoCount: 0, redoCount: 0, sentenceCount: 0, paragraphCount: 0, meanSentenceWords: 0, meanParagraphWords: 0, revisionCount: 0 }, styleEligible: Boolean(row.style_eligible) }));
}

/**
 * The model-written summary of rhetorical habits costs a model call, so it is
 * rewritten only when there is meaningfully more writing to read: 25% more
 * words, or 200 more, or no summary yet.
 */
export function corpusGrewMeaningfully(previous: Pick<StyleFingerprint, "sourceWordCount" | "confidence"> | undefined, nextWordCount: number): boolean {
  if (!previous || previous.confidence.rhetoricalPatterns === 0) return true;
  const growth = nextWordCount - previous.sourceWordCount;
  return growth >= 200 || growth >= .25 * Math.max(1, previous.sourceWordCount);
}

/** Words of the writer's prose shown to the model that writes the rhetorical summary. */
export const SUMMARY_EVIDENCE_WORDS = 600;

export async function synthesizeStyleSummary(ai: Ai, fingerprint: StyleFingerprint): Promise<StyleFingerprint["rhetoricalPatterns"] | undefined> {
  const excerpts = selectExemplars("", fingerprint, SUMMARY_EVIDENCE_WORDS);
  if (excerpts.length < 2) return undefined;
  const examples = excerpts.map((item, index) => `Example ${index + 1} (${item.taskType}):\n${item.text}`).join("\n\n");
  try {
    const result = await ai.run("@cf/google/gemma-4-26b-a4b-it", { messages: [{ role: "system", content: "Analyze observable writing behavior only. Never infer identity, personality, intelligence, demographics, politics, or psychology. Return compact JSON." }, { role: "user", content: `From these genuine samples, identify only evidence-supported, actionable writing tendencies. Do not repeat topic nouns. Return JSON with arrays named sentenceConstruction, paragraphMovement, qualificationPatterns, argumentPatterns, transitionPatterns, lexicalPreferences, avoidedPatterns.\n\n${examples}` }], chat_template_kwargs: { enable_thinking: false }, max_tokens: 700, temperature: 0.15 });
    const raw = typeof result === "object" && result && "response" in result && typeof result.response === "string" ? result.response : typeof result === "object" && result && "choices" in result && Array.isArray(result.choices) ? (result.choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content : undefined;
    if (typeof raw !== "string") return undefined;
    const parsed = JSON.parse(raw.replace(/^```json\s*/i, "").replace(/\s*```$/, "")) as Partial<StyleFingerprint["rhetoricalPatterns"]>;
    const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 5) : [];
    return { sentenceConstruction: list(parsed.sentenceConstruction), paragraphMovement: list(parsed.paragraphMovement), qualificationPatterns: list(parsed.qualificationPatterns), argumentPatterns: list(parsed.argumentPatterns), transitionPatterns: list(parsed.transitionPatterns), lexicalPreferences: list(parsed.lexicalPreferences), avoidedPatterns: list(parsed.avoidedPatterns) };
  } catch (error) {
    // A summary that cannot be built is left out. It never blocks a save or a transform.
    logAiFailure("style_summary", classifyAiError(error));
    return undefined;
  }
}

/** Labels that need no model. They stand in until a synthesized summary exists. */
function measuredPatterns(fingerprint: StyleFingerprint, sessions: WritingSession[]): StyleFingerprint["rhetoricalPatterns"] {
  return {
    sentenceConstruction: [fingerprint.statistics.meanSentenceWords > 20 ? "Develops ideas through connected clauses." : "Prefers relatively direct sentence construction."],
    paragraphMovement: [fingerprint.statistics.meanParagraphWords > 75 ? "Develops a point before moving to the next paragraph." : "Moves between compact, focused paragraphs."],
    qualificationPatterns: Object.keys(fingerprint.statistics.hedgeFrequency).length ? ["Uses observed qualification markers when appropriate."] : [],
    argumentPatterns: sessions.some((session) => session.taskType === "argument") ? ["Makes claims with explicit supporting reasons."] : [],
    transitionPatterns: Object.keys(fingerprint.statistics.transitionFrequency).length ? ["Uses observed transitions selectively."] : [], lexicalPreferences: [], avoidedPatterns: ["Does not imitate accidental typos or topic-specific nouns."],
  };
}

export interface RebuildResult { rebuilt: boolean; version?: number; sessions?: number; samples?: number; sourceWordCount?: number; summaryRefreshed?: boolean; thinkingProfileRefreshed?: boolean; checklistRefreshed?: boolean; checklistEntries?: number }

/**
 * Builds a new fingerprint version from everything the server holds for this
 * user: eligible sessions and pasted samples. Used when a profile is saved,
 * when a sample is added or deleted, and after a backfill. Without an active
 * profile there is nothing to attach a fingerprint to, so nothing is built.
 */
export async function rebuildFingerprint(db: EvidenceDatabase, ai: Ai, user: Pick<AppUser, "id">, profileOverride?: WriterProfile): Promise<RebuildResult> {
  const profile = profileOverride ?? await loadActiveProfile(db, user.id);
  if (!profile?.id) return { rebuilt: false };
  const [sessions, samples] = await Promise.all([loadEligibleSessions(db, user.id), loadSamples(db, user.id)]);
  const previousRow = await db.prepare("SELECT fingerprint_json FROM style_fingerprints WHERE user_id = ? ORDER BY version DESC LIMIT 1").bind(user.id).first<{ fingerprint_json: string }>();
  const previous = previousRow ? JSON.parse(previousRow.fingerprint_json) as StyleFingerprint : undefined;
  const fingerprint = buildStyleFingerprint(sessions, { ...profile, userId: user.id }, previous, samples);
  const refresh = corpusGrewMeaningfully(previous, fingerprint.sourceWordCount);
  const synthesized = refresh ? await synthesizeStyleSummary(ai, fingerprint) : undefined;
  if (synthesized) { fingerprint.rhetoricalPatterns = synthesized; fingerprint.confidence.rhetoricalPatterns = fingerprint.confidence.statistics; }
  else if (!refresh && previous) { fingerprint.rhetoricalPatterns = previous.rhetoricalPatterns; fingerprint.confidence.rhetoricalPatterns = previous.confidence.rhetoricalPatterns; }
  else { fingerprint.rhetoricalPatterns = measuredPatterns(fingerprint, sessions); fingerprint.confidence.rhetoricalPatterns = 0; }
  fingerprint.confidence.overall = Math.round((fingerprint.confidence.statistics + fingerprint.confidence.exemplars + fingerprint.confidence.rhetoricalPatterns) / 3);
  // The thinking profile is no longer used in generation. What was stored is
  // kept as it is, and no model call is spent on rebuilding it.
  if (previous?.thinkingProfile) fingerprint.thinkingProfile = previous.thinkingProfile;
  // The style checklist is rebuilt with one model call only when the written
  // corpus has changed. Its quotations are the writer's own text and stay in
  // the fingerprint. A failed call keeps the previous checklist.
  const checklist = await currentChecklist(ai, sessions, samples, previous?.styleChecklist);
  if (checklist.checklist) fingerprint.styleChecklist = checklist.checklist;
  const fingerprintId = crypto.randomUUID();
  await db.prepare("INSERT INTO style_fingerprints (id, user_id, writer_profile_id, version, fingerprint_json, source_session_count, source_word_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(fingerprintId, user.id, profile.id, fingerprint.version, JSON.stringify({ ...fingerprint, id: fingerprintId, writerProfileId: profile.id }), fingerprint.sourceSessionIds.length, fingerprint.sourceWordCount, fingerprint.createdAt, fingerprint.updatedAt).run();
  return { rebuilt: true, version: fingerprint.version, sessions: sessions.length, samples: samples.length, sourceWordCount: fingerprint.sourceWordCount, summaryRefreshed: Boolean(synthesized), thinkingProfileRefreshed: false, checklistRefreshed: checklist.refreshed, checklistEntries: checklist.checklist?.entries.length ?? 0 };
}

/**
 * A fingerprint stored under older rules measured rhythm on unfiltered text,
 * counted headings and wrapped lines as sentences, and held a thin excerpt
 * pool. Its text-derived statistics are rebuilt in memory from the same
 * sessions and samples before use, so existing writers benefit without
 * recalibrating or a migration. Everything else, the thinking profile
 * included, is kept as stored.
 */
export async function withCurrentEvidence(db: EvidenceDatabase, userId: string, fingerprint: StyleFingerprint): Promise<StyleFingerprint> {
  if (!needsEvidenceRefresh(fingerprint)) return fingerprint;
  const [sessions, samples] = await Promise.all([loadEligibleSessions(db, userId), loadSamples(db, userId)]);
  if (!sessions.length && !samples.length) return fingerprint;
  return refreshEvidence(fingerprint, sessions, samples);
}
