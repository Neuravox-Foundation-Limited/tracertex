import { contentStems } from "./styleCoverage";
import { assessSafety, type SafetyOptions } from "./styleGuards";
import { movementTokens } from "./styleMovement";

/**
 * Minimal reversion repair. A rewrite that slipped on one claim should not be
 * thrown away, and asking the model again tends to return the same slip.
 * Instead the fewest possible sentences are put back to the source wording.
 * Deterministic: no model call.
 *
 * Two callers use it. The safety gates revert whatever makes a candidate fail
 * them. The faithfulness judge names the sentences it wants reverted.
 *
 * The repair works one paragraph at a time. A source sentence is only ever
 * matched with, and put back into, its own paragraph, so reverting a sentence
 * cannot move it or its neighbours across a paragraph break. A source sentence
 * the candidate dropped is always put back, whatever else is reverted.
 */

interface Piece { text: string; paragraph: number; line: number }

function pieces(text: string): Piece[] {
  return text.split(/\n\s*\n/).flatMap((paragraph, paragraphIndex) => paragraph.split(/\n/).flatMap((line, lineIndex) =>
    line.split(/(?<=[.!?]["'”’)]?)\s+/u).map((part) => part.trim()).filter(Boolean).map((sentence) => ({ text: sentence, paragraph: paragraphIndex, line: lineIndex }))));
}

/** The sentences of a passage, in the order and division the repair works with. Judges number sentences this way. */
export const repairSentences = (text: string): string[] => pieces(text).map((piece) => piece.text);

function render(list: Piece[]): string {
  let output = "";
  list.forEach((piece, index) => {
    const previous = list[index - 1];
    output += !previous ? "" : previous.paragraph !== piece.paragraph ? "\n\n" : previous.line !== piece.line ? "\n" : " ";
    output += piece.text;
  });
  return output;
}

const overlap = (a: Set<string>, b: Set<string>) => { let shared = 0; for (const token of a) if (b.has(token)) shared += 1; return (2 * shared) / Math.max(1, a.size + b.size); };
const hardFailures = (source: string, text: string, options: SafetyOptions) => { const report = assessSafety(source, text, options); return report.protectedFactFailures + report.protectedTermFailures + report.registerViolations + report.semanticHardFailures + report.formViolations; };
const paragraphCount = (list: Piece[]) => new Set(list.map((piece) => piece.paragraph)).size;

/** A source sentence counts as dropped when under half of its content words survive in the candidate sentences that stand for it. */
const DROPPED_RECALL = .5;

interface Alignment { sourcePieces: Piece[]; candidatePieces: Piece[]; owner: number[]; unitOf: number[]; unitCount: number; forced: Set<number>; build(reverted: Set<number>): string; revertedSentences(reverted: Set<number>): number }

/**
 * Which source sentences each candidate sentence came from, grouped into units
 * that are reverted together. Undefined when the candidate does not keep the
 * source's paragraphs, because then no sentence can be placed with confidence.
 */
function align(source: string, candidate: string): Alignment | undefined {
  const sourcePieces = pieces(source); const candidatePieces = pieces(candidate);
  if (!sourcePieces.length || !candidatePieces.length || paragraphCount(sourcePieces) !== paragraphCount(candidatePieces)) return undefined;
  const sourceTokens = sourcePieces.map((piece) => new Set(movementTokens(piece.text)));
  const inParagraph = (paragraph: number) => sourcePieces.flatMap((piece, index) => piece.paragraph === paragraph ? [index] : []);
  // Each candidate sentence belongs to the source sentence of its own paragraph that it shares most with.
  const owner = candidatePieces.map((piece) => {
    const tokens = new Set(movementTokens(piece.text)); const candidates = inParagraph(piece.paragraph);
    return candidates.reduce((best, index) => overlap(tokens, sourceTokens[index]!) > overlap(tokens, sourceTokens[best]!) ? index : best, candidates[0]!);
  });
  // A source sentence nothing maps to was merged into a neighbour or dropped.
  // It travels with the nearest sentence of its own paragraph that does have a
  // counterpart: the one before it, or the one after when it opens the paragraph.
  const owned = new Set(owner);
  const unitOf = new Array<number>(sourcePieces.length).fill(-1); let unitCount = 0;
  for (const paragraph of [...new Set(sourcePieces.map((piece) => piece.paragraph))]) {
    const indices = inParagraph(paragraph); let current = -1; const waiting: number[] = [];
    for (const index of indices) {
      if (owned.has(index)) { current = unitCount; unitCount += 1; unitOf[index] = current; for (const earlier of waiting.splice(0)) unitOf[earlier] = current; }
      else if (current >= 0) unitOf[index] = current;
      else waiting.push(index);
    }
    // A paragraph none of whose sentences has a counterpart is one unit of its own.
    if (waiting.length) { for (const index of waiting) unitOf[index] = unitCount; unitCount += 1; }
  }
  // A unit is forced back to the source when the candidate sentences standing for it have lost one of its sentences.
  const forced = new Set<number>();
  for (let unit = 0; unit < unitCount; unit += 1) {
    const standing = new Set(candidatePieces.flatMap((piece, index) => unitOf[owner[index]!] === unit ? contentStems(piece.text) : []));
    const lost = sourcePieces.some((piece, index) => { if (unitOf[index] !== unit) return false; const stems = [...new Set(contentStems(piece.text))]; return stems.length >= 3 && stems.filter((stem) => standing.has(stem)).length / stems.length < DROPPED_RECALL; });
    if (lost) forced.add(unit);
  }
  const build = (chosen: Set<number>): string => {
    const reverted = new Set([...chosen, ...forced]); const emitted = new Set<number>(); const result: Piece[] = [];
    const emitSource = (unit: number) => { emitted.add(unit); sourcePieces.forEach((piece, index) => { if (unitOf[index] === unit) result.push(piece); }); };
    for (const paragraph of [...new Set(sourcePieces.map((piece) => piece.paragraph))]) {
      candidatePieces.forEach((piece, index) => {
        if (piece.paragraph !== paragraph) return;
        const unit = unitOf[owner[index]!]!;
        if (!reverted.has(unit)) { result.push(piece); return; }
        if (!emitted.has(unit)) emitSource(unit);
      });
      // A reverted unit with no candidate sentence of its own still goes back, in its own paragraph.
      for (const index of inParagraph(paragraph)) { const unit = unitOf[index]!; if (reverted.has(unit) && !emitted.has(unit)) emitSource(unit); }
    }
    return render(result);
  };
  const revertedSentences = (chosen: Set<number>) => sourcePieces.filter((_, index) => chosen.has(unitOf[index]!) || forced.has(unitOf[index]!)).length;
  return { sourcePieces, candidatePieces, owner, unitOf, unitCount, forced, build, revertedSentences };
}

export function repairBySentenceReversion(source: string, candidate: string, options: SafetyOptions = {}): { text: string; revertedSentences: number } | undefined {
  const alignment = align(source, candidate);
  if (!alignment) return undefined;
  const { unitCount, forced, build, revertedSentences } = alignment;
  if (hardFailures(source, candidate, options) === 0) return undefined;
  // Start from the source wording everywhere and put the candidate's sentences
  // back one unit at a time, keeping each only if the text stays safe. Several
  // offending sentences are handled as naturally as one.
  const reverted = new Set<number>(Array.from({ length: unitCount }, (_, index) => index));
  for (let index = 0; index < unitCount; index += 1) {
    if (forced.has(index)) continue;
    const trial = new Set(reverted); trial.delete(index);
    if (hardFailures(source, build(trial), options) === 0) reverted.delete(index);
  }
  if (reverted.size === unitCount || hardFailures(source, build(reverted), options) > 0) return undefined;
  return { text: build(reverted), revertedSentences: revertedSentences(reverted) };
}

/**
 * Puts named sentences back to their source wording. Output sentences are
 * numbered as repairSentences(candidate) numbers them and source sentences as
 * repairSentences(source) does, both from zero. Numbers out of range are
 * ignored. A candidate that does not keep the source's paragraphs cannot be
 * repaired sentence by sentence, so the whole source is returned.
 */
export function revertSentences(source: string, candidate: string, outputSentences: number[], sourceSentences: number[] = []): { text: string; revertedSentences: number } {
  const alignment = align(source, candidate);
  if (!alignment) return { text: source, revertedSentences: repairSentences(source).length };
  const { owner, unitOf, forced, build, revertedSentences } = alignment;
  const reverted = new Set<number>();
  for (const index of outputSentences) if (owner[index] !== undefined) reverted.add(unitOf[owner[index]!]!);
  for (const index of sourceSentences) if (unitOf[index] !== undefined && unitOf[index]! >= 0) reverted.add(unitOf[index]!);
  return reverted.size || forced.size ? { text: build(reverted), revertedSentences: revertedSentences(reverted) } : { text: candidate, revertedSentences: 0 };
}
