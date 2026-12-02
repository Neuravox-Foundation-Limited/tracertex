import type { EvidenceRegister, RevisionKind, WritingEvent, WritingSession } from "../editor/eventTypes";
import { applyEvent, diffText } from "../editor/sessionPlayback";

/**
 * Revision traces. A finished text shows what a writer ended up with. A
 * revision shows a choice: what they had, and what they put in its place.
 * These functions turn recorded editing events, and edits made to
 * TracerText's own output, into pairs of a sentence before and after.
 *
 * Everything here runs in the browser and is deterministic. The pairs are the
 * writer's private text.
 */

export interface DerivedPair { before: string; after: string; removed: string; inserted: string; at: number }

/** Events closer together than this, in the same place, belong to one revision. */
export const EPISODE_GAP_MS = 2_000;
export const MAX_PAIRS_PER_SESSION = 60;
const MAX_SENTENCE_CHARACTERS = 600;
const MAX_CHANGE_CHARACTERS = 300;

const isMutation = (event: WritingEvent): event is Extract<WritingEvent, { type: "insert" | "paste" | "delete" | "replace" }> => event.type === "insert" || event.type === "paste" || event.type === "delete" || event.type === "replace";
const removedLength = (event: WritingEvent) => event.type === "delete" ? event.text.length : event.type === "replace" ? event.removedText.length : 0;
const insertedLength = (event: WritingEvent) => event.type === "insert" || event.type === "paste" ? event.text.length : event.type === "replace" ? event.insertedText.length : 0;

/** The sentence, or run of sentences, that covers a stretch of a document. */
export function sentenceSpan(document: string, from: number, to: number): string {
  let start = Math.min(from, document.length);
  while (start > 0 && document[start - 1] !== "\n" && !(/[.!?]/.test(document[start - 2] ?? "") && /\s/.test(document[start - 1]!))) start -= 1;
  let end = Math.max(to, start);
  while (end < document.length && document[end] !== "\n" && !(/[.!?]/.test(document[end - 1] ?? "") && /\s/.test(document[end]!) && end > to)) end += 1;
  return document.slice(start, end).trim();
}

function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current.push(Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = current;
  }
  return previous[b.length]!;
}

const wordAround = (document: string, from: number, to: number) => { let start = from; let end = to; while (start > 0 && /\S/.test(document[start - 1]!)) start -= 1; while (end < document.length && /\S/.test(document[end]!)) end += 1; return document.slice(start, end); };

/**
 * A typo fix is a change of one or two characters inside a single word. It
 * says nothing about style, so it is not kept.
 */
export function isTypoFix(before: string, after: string): boolean {
  const diff = diffText(before, after);
  if (!diff) return true;
  if (/\s/.test(diff.removedText) || /\s/.test(diff.insertedText)) return false;
  const wordBefore = wordAround(before, diff.position, diff.position + diff.removedText.length); const wordAfter = wordAround(after, diff.position, diff.position + diff.insertedText.length);
  return !/\s/.test(wordBefore) && !/\s/.test(wordAfter) && distance(wordBefore, wordAfter) <= 2;
}

/** A pair from a document before and after one revision, or nothing when the change is not a revision worth keeping. */
function pairFrom(before: string, after: string, at: number): DerivedPair | undefined {
  const diff = diffText(before, after);
  // A revision replaces something with something. Text that was only added or only removed is not one.
  if (!diff || !diff.removedText.trim() || !diff.insertedText.trim()) return undefined;
  const sentenceBefore = sentenceSpan(before, diff.position, diff.position + diff.removedText.length); const sentenceAfter = sentenceSpan(after, diff.position, diff.position + diff.insertedText.length);
  if (!sentenceBefore || !sentenceAfter || sentenceBefore === sentenceAfter) return undefined;
  if (sentenceBefore.length > MAX_SENTENCE_CHARACTERS || sentenceAfter.length > MAX_SENTENCE_CHARACTERS) return undefined;
  if (isTypoFix(sentenceBefore, sentenceAfter)) return undefined;
  return { before: sentenceBefore, after: sentenceAfter, removed: diff.removedText.trim().slice(0, MAX_CHANGE_CHARACTERS), inserted: diff.insertedText.trim().slice(0, MAX_CHANGE_CHARACTERS), at };
}

/**
 * One pair for each revision episode in a recorded session. An episode starts
 * when the writer deletes or replaces text and runs on through whatever they
 * type in the same place without a pause. Keystroke-level events inside it
 * collapse into one before and one after. An episode that contains a paste is
 * left out: pasted text is not the writer's own choice of words.
 */
export function deriveRevisionPairs(session: Pick<WritingSession, "startingDocument" | "events">, limit = MAX_PAIRS_PER_SESSION): DerivedPair[] {
  const events = [...session.events].sort((a, b) => a.sequence - b.sequence);
  const pairs: DerivedPair[] = []; const seen = new Set<string>();
  let document = session.startingDocument;
  let episode: { before: string; started: number; last: number; low: number; high: number; pasted: boolean } | undefined;
  const close = () => {
    if (episode && !episode.pasted) {
      const pair = pairFrom(episode.before, document, episode.started);
      if (pair && !seen.has(`${pair.before}\n${pair.after}`)) { seen.add(`${pair.before}\n${pair.after}`); pairs.push(pair); }
    }
    episode = undefined;
  };
  for (const event of events) {
    if (event.type === "checkpoint") { close(); document = event.document; continue; }
    if (!isMutation(event)) continue;
    const here = event.position; const added = insertedLength(event); const removed = removedLength(event);
    const continues = episode && event.timestamp - episode.last <= EPISODE_GAP_MS && here >= episode.low - 1 && here <= episode.high + 1;
    if (!continues) {
      close();
      if (event.type === "delete" || event.type === "replace") episode = { before: document, started: event.timestamp, last: event.timestamp, low: here, high: here + added, pasted: false };
    } else if (episode) {
      episode.last = event.timestamp; episode.low = Math.min(episode.low, here); episode.high = Math.max(episode.high + added - removed, here + added);
      if (event.type === "paste") episode.pasted = true;
    }
    document = applyEvent(document, event);
  }
  close();
  return pairs.slice(0, limit);
}

const sentencesOf = (text: string) => text.split(/\n+/).flatMap((paragraph) => paragraph.split(/(?<=[.!?]["'”’)]?)\s+/u)).map((sentence) => sentence.replace(/\s+/g, " ").trim()).filter(Boolean);

/**
 * What the writer changed in TracerText's output, sentence by sentence. Each
 * changed sentence becomes a pair: the engine's sentence before, the writer's
 * after. A sentence the writer only added or only removed has no counterpart
 * and is left out.
 */
export function postEditPairs(engineOutput: string, finalText: string, at = 0): DerivedPair[] {
  const before = sentencesOf(engineOutput); const after = sentencesOf(finalText);
  // Longest common subsequence of sentences: what is left between matches is what changed.
  const table = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) for (let j = after.length - 1; j >= 0; j -= 1) table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const pairs: DerivedPair[] = []; let i = 0; let j = 0;
  const flush = (removed: string[], added: string[]) => {
    if (!removed.length || !added.length) return;
    const groups: Array<[string, string]> = removed.length === added.length ? removed.map((sentence, index) => [sentence, added[index]!]) : [[removed.join(" "), added.join(" ")]];
    for (const [old, fresh] of groups) {
      if (old.length > MAX_SENTENCE_CHARACTERS || fresh.length > MAX_SENTENCE_CHARACTERS || isTypoFix(old, fresh)) continue;
      const diff = diffText(old, fresh)!;
      pairs.push({ before: old, after: fresh, removed: diff.removedText.trim().slice(0, MAX_CHANGE_CHARACTERS), inserted: diff.insertedText.trim().slice(0, MAX_CHANGE_CHARACTERS), at });
    }
  };
  let removed: string[] = []; let added: string[] = [];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) { flush(removed, added); removed = []; added = []; i += 1; j += 1; }
    else if (j < after.length && (i === before.length || table[i]![j + 1]! >= table[i + 1]![j]!)) { added.push(after[j]!); j += 1; }
    else { removed.push(before[i]!); i += 1; }
  }
  flush(removed, added);
  return pairs.slice(0, MAX_PAIRS_PER_SESSION);
}

export interface RevisionUpload { sessionId: string; kind: RevisionKind; register: EvidenceRegister; pairs: DerivedPair[] }
export type UploadOutcome = "stored" | "nothing" | "pending" | "failed";

/**
 * Sends a session's pairs to the server. "pending" means the server cannot
 * store them yet, and the caller should try again another time. No pair is
 * ever written to the console.
 */
export async function uploadRevisionPairs(upload: RevisionUpload): Promise<UploadOutcome> {
  if (!upload.pairs.length) return "nothing";
  try {
    const response = await fetch("/api/revision-pairs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(upload) });
    if (response.ok) return "stored";
    const body = await response.json().catch(() => undefined) as { code?: unknown } | undefined;
    return body?.code === "MIGRATION_PENDING" ? "pending" : "failed";
  } catch { return "failed"; }
}
