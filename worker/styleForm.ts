import { rhythmSentences, rhythmWords, SHORT_SENTENCE_WORDS } from "../src/profile/rhythm";
import { isPassiveSentence } from "../src/profile/voice";
import { sentenceCoverage } from "./styleCoverage";

/**
 * Form gates. A rewrite can keep every fact and still damage a passage by the
 * way it is rebuilt: flipping sentences into the passive, shuffling the items
 * of a list, chaining "and … and …" where commas stood, folding a label into
 * its sentence, turning an instruction into a description, or padding. Each of
 * these was a cheap way to look different from the source. None is style.
 *
 * Every check compares the output with its own source, and with the writer's
 * measured habit where one exists. They are deterministic and never logged.
 */

const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

// ── Voice ────────────────────────────────────────────────────────────────────

/** A candidate may exceed both the source's and the writer's passive share by this much before it is refused. */
export const PASSIVE_MARGIN = .1;

export interface VoiceComparison { sourceShare: number; outputShare: number; writerShare?: number; sourcePassive: number; outputPassive: number; excessive: boolean }

export function compareVoice(input: string, output: string, writerShare?: number): VoiceComparison {
  const source = rhythmSentences(input); const target = rhythmSentences(output);
  const sourcePassive = source.filter(isPassiveSentence).length; const outputPassive = target.filter(isPassiveSentence).length;
  const sourceShare = source.length ? sourcePassive / source.length : 0; const outputShare = target.length ? outputPassive / target.length : 0;
  const excessive = outputPassive > sourcePassive && outputShare > Math.max(sourceShare, writerShare ?? 0) + PASSIVE_MARGIN;
  return { sourceShare: Number(sourceShare.toFixed(3)), outputShare: Number(outputShare.toFixed(3)), writerShare, sourcePassive, outputPassive, excessive };
}

// ── Lists and series ─────────────────────────────────────────────────────────

const SKIP = new Set("a an the this that these those its their his her our your some any each every all both other another such one two three of to in on at for with by from as is are was were be been it and or".split(" "));
const clean = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const lastWord = (text: string) => clean(wordsOf(text).at(-1) ?? "");
const firstContentWord = (text: string) => wordsOf(text).map(clean).find((word) => word.length > 2 && !SKIP.has(word)) ?? "";

/**
 * Series of three or more items in one clause ("A, B and C", "A, B, and C"),
 * each item reduced to one anchor word. Clauses that merely contain commas are
 * left alone: a middle item has at most five words, and the item before the
 * final "and" or "or" is short.
 */
export function seriesAnchors(text: string): string[][] {
  const found: string[][] = [];
  for (const clause of text.split(/[.!?;:\n]+/)) {
    const segments = clause.split(/,\s*/).map((segment) => segment.trim()).filter(Boolean);
    for (let start = 0; start < segments.length - 1; start += 1) {
      const anchors = [lastWord(segments[start]!)];
      for (let index = start + 1; index < segments.length; index += 1) {
        const segment = segments[index]!;
        const oxford = segment.match(/^(?:and|or)\s+(.+)$/i);
        // A series, once found, is not counted again from its second item.
        if (oxford) { anchors.push(firstContentWord(oxford[1]!)); if (anchors.length >= 3) { found.push(anchors); start = index; } break; }
        const final = segment.match(/^(.+?)\s+(?:and|or)\s+(.+)$/i);
        const middles = index - start - 1;
        if (final && wordsOf(final[1]!).length <= (middles ? 4 : 2)) { anchors.push(lastWord(final[1]!), firstContentWord(final[2]!)); found.push(anchors); start = index; break; }
        if (wordsOf(segment).length > 5) break;
        anchors.push(lastWord(segment));
      }
    }
  }
  return found.map((anchors) => anchors.filter((anchor) => anchor.length > 2 && !SKIP.has(anchor))).filter((anchors) => anchors.length >= 3);
}

const positions = (text: string, word: string) => [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}-])`, "giu"))].map((match) => match.index ?? 0);

/** Items of a source series that the output presents in a different order. */
export function reorderedSeries(input: string, output: string): string[] {
  const lower = output.toLowerCase(); const problems: string[] = [];
  for (const anchors of seriesAnchors(input)) {
    const where = anchors.map((anchor) => positions(lower, anchor));
    const swapped = anchors.some((_, index) => anchors.slice(index + 1).some((__, offset) => { const later = where[index + 1 + offset]!; const earlier = where[index]!; return earlier.length > 0 && later.length > 0 && Math.max(...later) < Math.min(...earlier); }));
    if (swapped) problems.push(anchors.join(", "));
  }
  return problems;
}

const CHAIN = /\b(and|or)\b[^,.;:\n]{0,45}\b\1\b[^,.;:\n]{0,45}\b\1\b/gi;
export const conjunctionChains = (text: string) => text.match(CHAIN)?.length ?? 0;

/** Comma lists that came back as "A and B and C". */
export function chainedSeries(input: string, output: string): string[] {
  const lower = output.toLowerCase(); const problems: string[] = [];
  for (const anchors of seriesAnchors(input)) {
    // Every join before the last one was a comma in the source.
    const chained = anchors.slice(0, -2).some((anchor, index) => positions(lower, anchor).some((from) => {
      const to = positions(lower, anchors[index + 1]!).find((position) => position > from && position - from < 90);
      if (to === undefined) return false;
      const between = lower.slice(from + anchor.length, to);
      return !/[,;:.]/.test(between) && /\b(?:and|or)\b/.test(between);
    }));
    if (chained) problems.push(anchors.join(", "));
  }
  if (!problems.length && conjunctionChains(output) > conjunctionChains(input)) problems.push("a run of repeated conjunctions");
  return problems;
}

// ── Labelled items ───────────────────────────────────────────────────────────

const LABEL = /^((?:[\p{L}\p{N}(][^\s:]*\s+){0,5}[^\s:.!?]+):\s+(?=[\p{Lu}\p{N}"“(])/u;
const withoutLabel = (paragraph: string) => paragraph.replace(LABEL, "");

/** The label of a paragraph of the form "Label: Text", or nothing. A label is short and its text starts like a sentence. */
export const labelOf = (paragraph: string): string | undefined => paragraph.trim().match(LABEL)?.[1];
export const isLabelledItem = (paragraph: string): boolean => labelOf(paragraph) !== undefined;
const paragraphLabels = (text: string) => text.split(/\n+/).map((paragraph) => labelOf(paragraph)).filter((label): label is string => label !== undefined);

/** Source labels that no longer open a paragraph of their own, with their colon, in the same order. */
export function lostLabels(input: string, output: string): string[] {
  const source = paragraphLabels(input); const target = paragraphLabels(output);
  const missing = source.filter((label) => !target.includes(label));
  if (missing.length) return missing;
  const kept = target.filter((label) => source.includes(label));
  return kept.join("\n") === source.join("\n") ? [] : ["the order of the labelled items"];
}

// ── Mood ─────────────────────────────────────────────────────────────────────

const IMPERATIVE_VERBS = new Set("add address agree allocate allow apply appoint ask assess assign avoid begin bring build call check choose collect compare complete conduct confirm consider contact continue create decide define deliver develop document draft draw engage ensure establish evaluate explain focus follow fund give help hire hold identify implement improve include invite involve keep launch lead leave let limit list make map measure meet monitor move note offer open pay pick place plan prepare prioritise prioritize provide publish put raise read record recruit reduce rely remove report require review run schedule screen secure see seek select send set settle share show sign start state stop submit support take target tell test track train treat try turn update use verify visit wait work write".split(" "));
/** Verbs that are just as often nouns at the start of a sentence ("Test results show …"). */
const NOUN_LIKE = new Set("test plan report work support review focus target record check note map lead fund document schedule state list call help draft place turn pay sign visit measure set run start stop track update screen use".split(" "));
const FINITE = new Set("is are was were has have had will would should can could may might must do does did show shows suggest suggests indicate indicates remain remains".split(" "));

/** The verb of an imperative sentence ("Agree terms first." gives "agree", "Do not select …" gives "select"), or nothing. */
export function imperativeVerb(sentence: string): string | undefined {
  const tokens = wordsOf(withoutLabel(sentence.trim()).replace(/^(?:[-*•]|\(?\d+[.)])\s+/, "")).map(clean).filter(Boolean);
  let index = 0;
  if (tokens[0] === "please") index = 1;
  if (tokens[index] === "do" && tokens[index + 1] === "not") index += 2; else if (tokens[index] === "don't" || tokens[index] === "never") index += 1;
  const verb = tokens[index];
  if (!verb || !IMPERATIVE_VERBS.has(verb)) return undefined;
  if (FINITE.has(tokens[index + 1] ?? "")) return undefined;
  if (index === 0 && NOUN_LIKE.has(verb) && (FINITE.has(tokens[2] ?? "") || /s$/.test(tokens[1] ?? "") && FINITE.has(tokens[2] ?? ""))) return undefined;
  return verb;
}

/** Source instructions whose verb no longer stands in the imperative in the output. */
export function lostImperatives(input: string, output: string): string[] {
  const verbs = [...new Set(rhythmSentences(input).map(imperativeVerb).filter((verb): verb is string => Boolean(verb)))];
  return verbs.filter((verb) => !new RegExp(`(?:^|[.!?:;]\\s+|\\n|,\\s+|\\b(?:then|and|not|never|please|also)\\s+)${verb}\\b`, "im").test(output));
}

// ── Length ───────────────────────────────────────────────────────────────────

/** Output length stays within about a tenth of the source. Very short passages get a few words of slack. */
export const LENGTH_TOLERANCE = .12;
export function lengthDrift(input: string, output: string): number {
  const source = wordsOf(input).length; const target = wordsOf(output).length;
  return Math.abs(target - source) > Math.max(4, Math.round(source * LENGTH_TOLERANCE)) ? target - source : 0;
}

// ── Paragraphs ───────────────────────────────────────────────────────────────

const paragraphCount = (text: string) => text.split(/\n+/).filter((part) => part.trim()).length;
/** A passage of several paragraphs keeps that many: paragraphs are neither merged nor split. */
export const paragraphsChanged = (input: string, output: string): boolean => paragraphCount(input) > 1 && paragraphCount(input) !== paragraphCount(output);

// ── Sentence division ────────────────────────────────────────────────────────

export interface DivisionMeasure { sentences: number; median: number; shortShare: number }

/** Sentence count, median sentence length in words, and the share of sentences of eight words or fewer. */
export function measureDivision(text: string): DivisionMeasure {
  const lengths = rhythmSentences(text).map((sentence) => rhythmWords(sentence).length).sort((a, b) => a - b);
  if (!lengths.length) return { sentences: 0, median: 0, shortShare: 0 };
  const middle = lengths.length / 2;
  const median = lengths.length % 2 ? lengths[Math.floor(middle)]! : (lengths[middle - 1]! + lengths[middle]!) / 2;
  return { sentences: lengths.length, median, shortShare: Number((lengths.filter((length) => length <= SHORT_SENTENCE_WORDS).length / lengths.length).toFixed(3)) };
}

/** What the writer's own prose in this register measures: the lower quartile of sentence length and the share of short sentences. */
export interface WriterDivision { p25: number; shortSentenceShare: number }
/** A candidate may exceed the writer's share of short sentences by this much. */
export const SHORT_SHARE_MARGIN = .1;

/**
 * A passage chopped into sentences shorter than this writer writes. A source
 * that was already that short is not held against the rewrite: only a rewrite
 * that made it shorter is refused. Without a measured writer the source's own
 * division is the reference.
 */
export function overSplit(input: string, output: string, writer?: WriterDivision): string | undefined {
  const source = measureDivision(input); const target = measureDivision(output);
  if (target.sentences < 3 || target.sentences <= source.sentences) return undefined;
  if (writer) {
    if (target.median < writer.p25 && target.median < source.median) return `Output sentences have a median of ${target.median} words. This writer's shorter sentences run to about ${writer.p25}, and the source's median is ${source.median}.`;
    if (target.shortShare > writer.shortSentenceShare + SHORT_SHARE_MARGIN && target.shortShare > source.shortShare) return `${Math.round(target.shortShare * 100)}% of output sentences have ${SHORT_SENTENCE_WORDS} words or fewer, against ${Math.round(writer.shortSentenceShare * 100)}% for this writer and ${Math.round(source.shortShare * 100)}% in the source.`;
    return undefined;
  }
  if (target.median < source.median - 3 || target.shortShare > source.shortShare + SHORT_SHARE_MARGIN) return `Output sentences have a median of ${target.median} words against ${source.median} in the source.`;
  return undefined;
}

/** With no written evidence of how this writer builds sentences in this register, the source's sentence boundaries stand. */
export const boundariesChanged = (input: string, output: string): boolean => rhythmSentences(input).length !== rhythmSentences(output).length;

// ── All together ─────────────────────────────────────────────────────────────

export type FormGate = "SENTENCE_COVERAGE" | "BOUNDARIES" | "OVER_SPLIT" | "PARAGRAPHS" | "VOICE" | "LIST_ORDER" | "CONJUNCTION_CHAIN" | "LABEL" | "MOOD" | "LENGTH";
export interface FormReport { violations: number; voice: VoiceComparison; warnings: string[]; corrections: string[]; /** Which gates refused the output. Codes only. */ gates: FormGate[] }

export interface FormOptions {
  /** The writer's measured share of passive sentences. */
  writerPassiveShare?: number;
  /** The writer's sentence division in the draft's register. */
  writerDivision?: WriterDivision;
  /** Set when there is no written evidence in the draft's register: sentences may be reworded and never split or joined. */
  keepBoundaries?: boolean;
}

export function assessForm(input: string, output: string, options: FormOptions = {}): FormReport {
  const voice = compareVoice(input, output, options.writerPassiveShare);
  const split = options.keepBoundaries ? undefined : overSplit(input, output, options.writerDivision);
  const reordered = reorderedSeries(input, output); const chained = chainedSeries(input, output);
  const labels = lostLabels(input, output); const imperatives = lostImperatives(input, output);
  const drift = lengthDrift(input, output);
  const coverage = sentenceCoverage(input, output);
  // A changed paragraph count and a general change of length have gates of their own below.
  const lost = coverage.missing > 0 || coverage.outOfOrder > 0 || coverage.shortBy > 0;
  const notes = [
    lost ? ["SENTENCE_COVERAGE", coverage.missing ? `Output loses ${coverage.missing} source sentence${coverage.missing === 1 ? "" : "s"} from ${coverage.missing === 1 ? "its" : "their"} paragraph${coverage.misplaced ? ", moved into another paragraph" : ""}.` : coverage.outOfOrder ? "Output changes the order of sentences inside a paragraph." : `Output is ${coverage.shortBy} words shorter than the source allows.`, "Every sentence of the source keeps its place: the same paragraph, the same order, nothing left out. Put back what was dropped or moved."] : undefined,
    options.keepBoundaries && boundariesChanged(input, output) ? ["BOUNDARIES", `Output has ${rhythmSentences(output).length} sentences where the source has ${rhythmSentences(input).length}.`, "Keep every sentence boundary of the source. Do not split or join sentences. Change wording inside them only."] : undefined,
    split ? ["OVER_SPLIT", split, "The passage was cut into sentences shorter than this writer writes. Rejoin the sentences that were split and remove follow-on sentences that begin \"This includes\" or \"This\"."] : undefined,
    paragraphsChanged(input, output) ? ["PARAGRAPHS", `Output has ${paragraphCount(output)} paragraphs where the source has ${paragraphCount(input)}.`, `Keep the source's ${paragraphCount(input)} paragraphs, each with the same content, and merge or split none of them.`] : undefined,
    voice.excessive ? ["VOICE", `Output uses the passive in ${voice.outputPassive} sentences where the source uses it in ${voice.sourcePassive}.`, "Too many sentences were turned into the passive. Put them back in the active voice the source uses."] : undefined,
    ...reordered.map((series) => ["LIST_ORDER", `Output reorders the items of a list (${series}).`, `Keep the items of the list in the source's order: ${series}.`]),
    ...chained.map((series) => ["CONJUNCTION_CHAIN", `Output replaces a comma list with repeated conjunctions (${series}).`, `Write the list with commas as the source does, not as "and … and …": ${series}.`]),
    ...labels.map((label) => ["LABEL", `Output loses a label or its colon (${label}).`, `Each labelled item keeps its label and colon at the start of its own paragraph: ${label}.`]),
    ...imperatives.map((verb) => ["MOOD", `Output turns an instruction into a description (“${verb}”).`, `The instruction beginning “${verb}” stays an instruction, in the imperative.`]),
    drift ? ["LENGTH", `Output is ${Math.abs(drift)} words ${drift > 0 ? "longer" : "shorter"} than the source.`, drift > 0 ? "The passage grew. Say the same thing in about as many words as the source." : "The passage shrank. Carry every point of the source."] : undefined,
  ].filter((note): note is string[] => Boolean(note));
  return { violations: notes.length, voice, warnings: notes.map((note) => note[1]!), corrections: notes.map((note) => note[2]!), gates: [...new Set(notes.map((note) => note[0] as FormGate))] };
}
