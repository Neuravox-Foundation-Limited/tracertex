import type { EvidenceKind, EvidenceRegister, SentenceFunction, TransferPair } from "../src/editor/eventTypes";
import type { AiFailureCode } from "./aiErrors";
import type { HeldOutReport } from "./heldOut";
import { type EvidenceDatabase, loadEligibleSessions, loadSamples } from "./styleEvidence";
import { buildTransferPairs, corpusKey, pairCounts, pairPassages, type PairBuildReport } from "./transferPairs";

/**
 * Where transfer pairs are kept. Every query is scoped by the signed-in
 * user's id. Pair text stays on the server: it is read for a transform and is
 * never returned by a route or written to a log.
 */

/** True for the error D1 raises when migration 0006 has not been applied yet. */
const missingTable = (error: unknown): boolean => error instanceof Error && /no such table: transfer_pair/i.test(error.message);

type PairCounts = ReturnType<typeof pairCounts>;
/** The numbers from one build. No passage text. */
export interface PairBuildSummary { passages: number; kept: number; rejected: PairBuildReport["rejected"]; natural: number; modelCalls: number; neurons: number; aiFailures: Partial<Record<AiFailureCode, number>>; counts: PairCounts }
export interface PairStatus { built: boolean; counts: PairCounts; corpusKey?: string; builtAt?: string; /** True when the stored pairs were built from a different corpus, or nothing is stored. */ stale: boolean; summary?: PairBuildSummary; heldOut?: HeldOutReport }
export interface PairRebuildResult extends PairStatus { rebuilt: boolean; /** True when the model could not be reached and the stored pairs were left as they were. */ failed: boolean; aiFailures: Partial<Record<AiFailureCode, number>> }

interface PairRow { id: string; source_id: string; kind: EvidenceKind; register: EvidenceRegister; origin: "generated" | "natural"; sentence_function: SentenceFunction; neutral: string; original: string; neutral_words: number; original_words: number }
interface BuildRow { corpus_key: string; built_at: string; summary_json: string; held_out_json: string | null }

const storedId = (userId: string, pairId: string) => `${userId}:${pairId}`;
const parse = <T>(value: string | null | undefined): T | undefined => { if (!value) return undefined; try { return JSON.parse(value) as T; } catch { return undefined; } };

/**
 * The user's pairs. Returns an empty list when the table does not exist yet,
 * so a transform never fails because a migration is still to be applied.
 */
/** Whether the tables from migration 0006 exist. Building pairs costs model calls, so it is not started when there is nowhere to store them. */
export async function pairTablesReady(db: EvidenceDatabase): Promise<boolean> {
  try { await db.prepare("SELECT user_id FROM transfer_pair_builds LIMIT 1").bind().first<{ user_id: string }>(); await db.prepare("SELECT id FROM transfer_pairs LIMIT 1").bind().first<{ id: string }>(); return true; }
  catch (error) { if (missingTable(error)) return false; throw error; }
}

export async function loadPairs(db: EvidenceDatabase, userId: string): Promise<TransferPair[]> {
  try {
    const rows = await db.prepare("SELECT id, source_id, kind, register, origin, sentence_function, neutral, original, neutral_words, original_words FROM transfer_pairs WHERE user_id = ? ORDER BY id").bind(userId).all<PairRow>();
    const prefix = `${userId}:`;
    return rows.results.map((row) => ({ id: row.id.startsWith(prefix) ? row.id.slice(prefix.length) : row.id, sourceId: row.source_id, kind: row.kind, register: row.register, origin: row.origin, sentenceFunction: row.sentence_function, neutral: row.neutral, original: row.original, neutralWords: row.neutral_words, originalWords: row.original_words }));
  } catch (error) { if (missingTable(error)) return []; throw error; }
}

async function loadBuild(db: EvidenceDatabase, userId: string): Promise<BuildRow | undefined> {
  try { return await db.prepare("SELECT corpus_key, built_at, summary_json, held_out_json FROM transfer_pair_builds WHERE user_id = ?").bind(userId).first<BuildRow>() ?? undefined; }
  catch (error) { if (missingTable(error)) return undefined; throw error; }
}

/** Counts and dates for the user's pairs. With a current corpus key it also says whether the pairs are out of date. */
export async function pairStatus(db: EvidenceDatabase, userId: string, currentKey?: string): Promise<PairStatus> {
  const [pairs, build] = await Promise.all([loadPairs(db, userId), loadBuild(db, userId)]);
  const summary = parse<PairBuildSummary>(build?.summary_json); const heldOut = parse<HeldOutReport>(build?.held_out_json);
  return { built: Boolean(build), counts: pairCounts(pairs), ...(build ? { corpusKey: build.corpus_key, builtAt: build.built_at } : {}), stale: !build || (currentKey !== undefined && currentKey !== build.corpus_key), ...(summary ? { summary } : {}), ...(heldOut ? { heldOut } : {}) };
}

/** Replaces the user's pairs with a new set and records the build. An earlier held-out result no longer applies and is cleared. */
export async function replacePairs(db: EvidenceDatabase, userId: string, pairs: TransferPair[], key: string, summary: PairBuildSummary, now = new Date().toISOString()): Promise<void> {
  await db.prepare("DELETE FROM transfer_pairs WHERE user_id = ?").bind(userId).run();
  for (const pair of pairs) {
    await db.prepare("INSERT INTO transfer_pairs (id, user_id, source_id, kind, register, origin, sentence_function, neutral, original, neutral_words, original_words, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(storedId(userId, pair.id), userId, pair.sourceId, pair.kind, pair.register, pair.origin, pair.sentenceFunction, pair.neutral, pair.original, pair.neutralWords, pair.originalWords, now).run();
  }
  await db.prepare("INSERT INTO transfer_pair_builds (user_id, corpus_key, built_at, summary_json, held_out_json) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(user_id) DO UPDATE SET corpus_key=excluded.corpus_key, built_at=excluded.built_at, summary_json=excluded.summary_json, held_out_json=NULL")
    .bind(userId, key, now, JSON.stringify(summary)).run();
}

/** Stores the numbers from a held-out check beside the build they belong to. */
export async function saveHeldOut(db: EvidenceDatabase, userId: string, report: HeldOutReport): Promise<void> {
  await db.prepare("UPDATE transfer_pair_builds SET held_out_json = ? WHERE user_id = ?").bind(JSON.stringify(report), userId).run();
}

/**
 * Builds the user's pairs from the writing the server holds. It is an explicit
 * action, because every build costs model calls. With an unchanged corpus and
 * no force it makes no call. A build the model could not serve leaves the
 * stored pairs as they were.
 */
export async function rebuildPairs(db: EvidenceDatabase, ai: Ai, userId: string, options: { force?: boolean; now?: string } = {}): Promise<PairRebuildResult> {
  const [sessions, samples] = await Promise.all([loadEligibleSessions(db, userId), loadSamples(db, userId)]);
  const passages = pairPassages(sessions, samples); const key = corpusKey(passages);
  const before = await pairStatus(db, userId, key);
  if (!options.force && before.built && !before.stale) return { ...before, rebuilt: false, failed: false, aiFailures: {} };
  const report = await buildTransferPairs(ai, passages, samples);
  const failures = Object.values(report.aiFailures).reduce((sum, count) => sum + (count ?? 0), 0);
  if (report.kept === 0 && failures > 0) {
    // Counts and codes only.
    console.error(JSON.stringify({ message: "transfer pair build failed", userId, passages: report.passages, modelCalls: report.modelCalls, aiFailures: report.aiFailures }));
    return { ...before, rebuilt: false, failed: true, aiFailures: report.aiFailures };
  }
  const summary: PairBuildSummary = { passages: report.passages, kept: report.kept, rejected: report.rejected, natural: report.natural, modelCalls: report.modelCalls, neurons: report.neurons, aiFailures: report.aiFailures, counts: pairCounts(report.pairs) };
  await replacePairs(db, userId, report.pairs, key, summary, options.now);
  console.log(JSON.stringify({ message: "transfer pairs built", userId, ...summary }));
  return { ...await pairStatus(db, userId, key), rebuilt: true, failed: false, aiFailures: report.aiFailures };
}

/** The corpus key for what the server holds now, for a status that can say "out of date". */
export async function currentCorpusKey(db: EvidenceDatabase, userId: string): Promise<string> {
  const [sessions, samples] = await Promise.all([loadEligibleSessions(db, userId), loadSamples(db, userId)]);
  return corpusKey(pairPassages(sessions, samples));
}
