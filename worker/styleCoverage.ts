/**
 * Sentence coverage. Every sentence of a source section has to be accounted
 * for in the output: present as it was, or rewritten, split or merged, in the
 * same paragraph and in the same order. A rewrite may change how a point is
 * put. It may not lose the point or carry it into another paragraph.
 *
 * Deterministic, and run after every repair, because a repair that reverts
 * one sentence must never cost another.
 */

const paragraphsOf = (text: string) => text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
const sentencesOf = (paragraph: string) => paragraph.split(/\n/).flatMap((line) => line.split(/(?<=[.!?]["'”’)]?)\s+/u)).map((part) => part.trim()).filter(Boolean);
const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);
/** Content words, cut to a short stem so "agreed" and "agreement" count as one. Numbers count in full. */
export const contentStems = (text: string): string[] => (text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).filter((word) => word.length > 3 || /\d/.test(word)).map((word) => /\d/.test(word) ? word : word.slice(0, 5));

/** A source sentence is accounted for when this share of its content words appears in up to three neighbouring output sentences. */
export const SENTENCE_RECALL = .6;
/** Output more than this share shorter than its source has lost something. */
export const MAX_SHORTFALL = .05;

export interface CoverageReport {
  ok: boolean;
  /** Source sentences with no counterpart in their own paragraph of the output. */
  missing: number;
  /** Of those, the ones that turn up in a different paragraph. */
  misplaced: number;
  /** Source sentences whose counterpart comes before that of an earlier sentence. */
  outOfOrder: number;
  paragraphsDiffer: boolean;
  /** Words by which the output falls short of the source beyond the allowance, or 0. */
  shortBy: number;
}

/**
 * Where in a list of output sentences a source sentence is best accounted for,
 * and how fully. A single output sentence is tried first, then two neighbours,
 * then three, so that a sentence which survives whole is placed exactly and a
 * swap of two sentences is not hidden inside a wider window.
 */
function bestWindow(stems: string[], output: string[][]): { recall: number; start: number } {
  let best = { recall: 0, start: -1 };
  for (let size = 1; size <= 3; size += 1) {
    for (let start = 0; start + size <= output.length; start += 1) {
      const window = new Set(output.slice(start, start + size).flat());
      const recall = stems.filter((stem) => window.has(stem)).length / stems.length;
      if (recall > best.recall + 1e-9) best = { recall, start };
    }
    if (best.recall >= SENTENCE_RECALL) return best;
  }
  return best;
}

export function sentenceCoverage(source: string, output: string): CoverageReport {
  const sourceParagraphs = paragraphsOf(source); const outputParagraphs = paragraphsOf(output);
  const sourceWords = wordsOf(source).length; const outputWords = wordsOf(output).length;
  const allowance = Math.max(3, Math.round(sourceWords * MAX_SHORTFALL));
  const shortBy = sourceWords - outputWords > allowance ? sourceWords - outputWords - allowance : 0;
  const paragraphsDiffer = sourceParagraphs.length !== outputParagraphs.length;
  let missing = 0; let misplaced = 0; let outOfOrder = 0;
  const everyOutput = outputParagraphs.map((paragraph) => sentencesOf(paragraph).map(contentStems));
  sourceParagraphs.forEach((paragraph, index) => {
    const here = everyOutput[index] ?? []; let reached = -1;
    for (const sentence of sentencesOf(paragraph)) {
      const stems = [...new Set(contentStems(sentence))];
      // A sentence with almost no content words ("It did.") cannot be matched reliably and is not held against the output.
      if (stems.length < 3) continue;
      const found = bestWindow(stems, here);
      if (found.recall < SENTENCE_RECALL) {
        missing += 1;
        if (everyOutput.some((other, otherIndex) => otherIndex !== index && bestWindow(stems, other).recall >= SENTENCE_RECALL)) misplaced += 1;
        continue;
      }
      if (found.start < reached) outOfOrder += 1;
      reached = Math.max(reached, found.start);
    }
  });
  return { ok: !paragraphsDiffer && missing === 0 && outOfOrder === 0 && shortBy === 0, missing, misplaced, outOfOrder, paragraphsDiffer, shortBy };
}
