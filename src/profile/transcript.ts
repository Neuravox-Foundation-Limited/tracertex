/**
 * Cleaning for transcripts of the user talking. A transcript shows which words
 * a person reaches for and how they make a point. Its commas, full stops and
 * sentence breaks were put there by a transcriber or a speech model, so they
 * are thrown away here and nothing downstream can measure them.
 */

const STAMP = "(?:\\(\\s*\\d{1,2}:\\d{2}(?::\\d{2})?\\s*\\)|\\[\\s*\\d{1,2}:\\d{2}(?::\\d{2})?\\s*\\])?";
const GENERIC_LABEL = new RegExp(`^\\s*(?:speaker|interviewer|interviewee|host|guest|me|q|a)\\s*_?\\d*\\s*${STAMP}\\s*:\\s+`, "i");
/** A name before a colon. It counts as a speaker label only when the same name labels two or more lines. */
const NAME_LABEL = new RegExp(`^\\s*(\\p{Lu}[\\p{L}.'’-]*(?:\\s\\p{Lu}[\\p{L}.'’-]*){0,2})\\s*${STAMP}\\s*:\\s+`, "u");
const TIMESTAMP = /[[(]?\b\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\b[\])]?(?:\s*-->\s*[[(]?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?[\])]?)?/g;
const TAG_QUESTION = /,?\s*\b(?:right|you know|you see|okay|ok|yeah|isn['’]t it|is it|aren['’]t they|wasn['’]t it|doesn['’]t it|don['’]t you think|do you know what i mean|know what i mean)\s*\?/gi;
/** A word cut off with a dash, as in "impor- important". */
const CUT_OFF_WORD = /\b[\p{L}]+[-–—]+(?=\s|$)/gu;
/** "like" set off by commas, or doubled, is a filler. Elsewhere it is a word. */
const FILLER_LIKE = /,\s*like\s*,|\blike\s*,\s*like\b/gi;

const SINGLE_FILLERS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "ah", "ahh", "hmm", "hm", "mm", "mmm", "uhm"]);
const PHRASE_FILLERS = [["you", "know"], ["i", "mean"], ["sort", "of"], ["kind", "of"]];
const LINE_WORDS = 30;

function withoutFillers(tokens: string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (SINGLE_FILLERS.has(tokens[index]!)) continue;
    const phrase = PHRASE_FILLERS.find((words) => words.every((word, offset) => tokens[index + offset] === word));
    if (phrase) { index += phrase.length - 1; continue; }
    kept.push(tokens[index]!);
  }
  return kept;
}

/** Drops the first copy of anything said twice in a row, from one word up to four. This also removes a restarted clause. */
function withoutImmediateRepeats(tokens: string[]): string[] {
  let current = tokens;
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (let size = 4; size >= 1; size -= 1) {
      const kept: string[] = [];
      for (let index = 0; index < current.length; index += 1) {
        const repeated = index + 2 * size <= current.length && Array.from({ length: size }, (_, offset) => current[index + offset] === current[index + size + offset]).every(Boolean);
        if (repeated) { index += size - 1; changed = true; continue; }
        kept.push(current[index]!);
      }
      current = kept;
    }
    if (!changed) break;
  }
  return current;
}

/** The words of a transcript after cleaning, in order, lower case, with no punctuation. */
export function transcriptWords(text: string): string[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(TIMESTAMP, " "));
  const names = raw.map((line) => line.match(NAME_LABEL)?.[1]).filter((name): name is string => Boolean(name));
  const speakers = new Set(names.filter((name) => names.filter((other) => other === name).length >= 2));
  const lines = raw.map((line) => { const name = line.match(NAME_LABEL)?.[1]; return name && speakers.has(name) ? line.replace(NAME_LABEL, "") : line.replace(GENERIC_LABEL, ""); });
  const prepared = lines.join(" ").replace(TAG_QUESTION, " ").replace(CUT_OFF_WORD, " ").replace(FILLER_LIKE, " ").toLowerCase().replace(/’/g, "'");
  // Every mark goes. Apostrophes and hyphens survive only inside a word.
  const tokens = prepared.replace(/[^\p{L}\p{N}'\s-]/gu, " ").split(/\s+/).map((token) => token.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);
  return withoutImmediateRepeats(withoutFillers(tokens));
}

/**
 * A transcript reduced to what the speaker said: no speaker labels or
 * timestamps, no fillers, no immediate repeats, no false starts, no tag
 * questions, and no punctuation or sentence boundaries at all. The line breaks
 * in the result fall every 30 words and mean nothing.
 */
export function cleanTranscript(text: string): string {
  const words = transcriptWords(text);
  const lines: string[] = [];
  for (let index = 0; index < words.length; index += LINE_WORDS) lines.push(words.slice(index, index + LINE_WORDS).join(" "));
  return lines.join("\n");
}

export const transcriptWordCount = (text: string): number => transcriptWords(text).length;
