/**
 * Running prose only. A pasted report carries headings, bullet lists, table
 * rows, captions and references. Counted as sentences they make a writer look
 * like someone who writes in six-word fragments, and the engine then splits
 * real prose to match. Everything that measures how a writer builds sentences,
 * and every excerpt shown to the model, goes through this filter first.
 */

const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);
const ENDS_SENTENCE = /[.!?]["'”’)\]]*$/;
const ENDS_CLAUSE = /[.!?;:]["'”’)\]]*$/;

/** A line needs at least this many words to count as prose. */
export const MIN_PROSE_LINE_WORDS = 8;

/**
 * Lines of one paragraph that an editor wrapped at a fixed width, as opposed
 * to separate short paragraphs, headings or list items on consecutive lines.
 */
export function isHardWrapped(lines: string[]): boolean {
  if (lines.length < 2 || lines.some((line) => line.length > 120)) return false;
  const head = lines.slice(0, -1);
  if (lines.length === 2) return head[0]!.length >= 60 && !ENDS_CLAUSE.test(head[0]!) && /^\p{Ll}/u.test(lines[1]!);
  const longest = Math.max(...head.map((line) => line.length)); const shortest = Math.min(...head.map((line) => line.length));
  const open = head.filter((line) => !ENDS_CLAUSE.test(line)).length;
  return shortest >= 40 && shortest >= .75 * longest && open >= .6 * head.length && lines.at(-1)!.length <= longest + 10;
}

const BULLET = /^(?:[-*•·–—▪◦‣>]|\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|\(?[ivxlc]{1,5}[.)])\s+/i;
const CAPTION = /^(?:figure|fig\.|table|chart|box|plate|map|photo|image|source|sources|note|notes)\s*[\dA-Za-z.-]*\s*[:.–-]/i;
const HEADING_MARK = /^#{1,6}\s/;
const REFERENCE = /^\[\d+\]|^\d+\.\s+\p{Lu}[\p{L}'’-]+,\s+\p{Lu}\.|^\p{Lu}[\p{L}'’-]+,\s+(?:\p{Lu}\.\s*)+.*\(\d{4}[a-z]?\)|\(\d{4}[a-z]?\)\.\s+\p{Lu}.*\.\s|\bet al\.,?\s+\(?\d{4}|\bdoi\s*:|\b10\.\d{4,9}\/|\bRetrieved from\b|\bpp?\.\s*\d+\s*[–-]\s*\d+|\b\d+\(\d+\),\s*\d+/iu;
const isTableLike = (line: string) => /\t|\s\|\s|^\|/.test(line) || (line.match(/\s{3,}/g)?.length ?? 0) >= 2 || (wordsOf(line).filter((word) => /^[\d.,%$€£()+-]+$/.test(word)).length >= .5 * wordsOf(line).length && wordsOf(line).length >= 3);
const isUrlLine = (line: string) => /^https?:\/\/\S+$/.test(line);

export type DroppedReason = "heading" | "list" | "table" | "caption" | "reference" | "short" | "no_sentence_end";

/** Why a line is not running prose, or undefined when it is. */
export function notProse(line: string): DroppedReason | undefined {
  const text = line.trim();
  if (HEADING_MARK.test(text)) return "heading";
  if (BULLET.test(text)) return "list";
  if (isTableLike(text) || isUrlLine(text)) return "table";
  if (CAPTION.test(text)) return "caption";
  if (REFERENCE.test(text)) return "reference";
  if (!ENDS_SENTENCE.test(text)) return wordsOf(text).length < MIN_PROSE_LINE_WORDS ? "heading" : "no_sentence_end";
  if (wordsOf(text).length < MIN_PROSE_LINE_WORDS) return "short";
  return undefined;
}

export interface ProseFilterReport { text: string; wordsBefore: number; wordsAfter: number; linesKept: number; dropped: Record<DroppedReason, number> }

const quantileOf = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;

/**
 * Rejoins lines that a PDF or an email client broke at a fixed width, even
 * where headings and paragraphs are not separated by blank lines. A line runs
 * on into the next when it has no closing punctuation and either the next line
 * starts in lower case or the line is as wide as the text's wrap width.
 */
export function unwrapLines(lines: string[]): string[] {
  const open = lines.filter((line) => line.length >= 40 && !ENDS_CLAUSE.test(line));
  const wrapped = open.length >= 3 && open.length >= .3 * lines.length;
  const width = wrapped ? quantileOf(lines.map((line) => line.length).sort((a, b) => a - b), .9) : Infinity;
  const result: string[] = []; let current = "";
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!; const next = lines[index + 1];
    current = current ? (/\p{Ll}-$/u.test(current) && /^\p{Ll}/u.test(line) ? `${current}${line}` : `${current} ${line}`) : line;
    const runsOn = next !== undefined && !ENDS_CLAUSE.test(line) && !BULLET.test(next) && !HEADING_MARK.test(next) && wordsOf(line).length >= 4 && (/^\p{Ll}/u.test(next) || line.length >= .8 * width);
    if (!runsOn) { result.push(current); current = ""; }
  }
  if (current) result.push(current);
  return result;
}

/** The paragraphs of a text that are running prose, with a count of what was left out and why. */
export function filterRunningProse(text: string): ProseFilterReport {
  const dropped: Record<DroppedReason, number> = { heading: 0, list: 0, table: 0, caption: 0, reference: 0, short: 0, no_sentence_end: 0 };
  const kept: string[] = [];
  const normal = text.replace(/\r\n?/g, "\n");
  for (const block of normal.split(/\n[ \t]*\n/)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    // A paragraph wrapped at a fixed width is one paragraph, not a run of unfinished lines.
    for (const line of isHardWrapped(lines) ? [lines.join(" ")] : unwrapLines(lines)) {
      const reason = notProse(line);
      if (reason) dropped[reason] += 1; else kept.push(line);
    }
  }
  const filtered = kept.join("\n\n");
  return { text: filtered, wordsBefore: wordsOf(normal).length, wordsAfter: wordsOf(filtered).length, linesKept: kept.length, dropped };
}

export const runningProse = (text: string): string => filterRunningProse(text).text;
