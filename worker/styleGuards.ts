import { compareProtectedFacts } from "../src/validation/compareProtectedFacts";
import { extractProtectedFacts } from "../src/validation/extractProtectedFacts";
import { assessForm, type FormOptions, type VoiceComparison } from "./styleForm";
import { rhythmSentences, rhythmWords } from "../src/profile/rhythm";

/**
 * Semantic and register safety. These checks decide whether a candidate may be
 * used at all; they never reward or penalise how much the expression moved.
 */

const FIRST_PERSON = /\b(?:I|me|my|mine|myself|we|us|our|ours|ourselves)\b/gi;

/**
 * Stance classes. The first four carry epistemic or deontic strength and may
 * neither appear nor disappear nor lose an occurrence. "will" and "would" are
 * too frequent for counting to mean much, so they are guarded against being
 * introduced, removed wholesale, or swapped on the same verb.
 */
const STANCE_CLASSES: Array<{ name: string; counted: boolean; pattern: RegExp }> = [
  { name: "filler", counted: true, pattern: /\b(?:I guess|I think|maybe|perhaps)\b/gi },
  { name: "tentative", counted: true, pattern: /\b(?:may|might|could|possibly|appears?|suggests?|likely|unlikely)\b/gi },
  { name: "advice", counted: true, pattern: /\b(?:should|recommend(?:s|ed|ing|ation)?|ought to)\b/gi },
  { name: "obligation", counted: true, pattern: /\b(?:must|requir(?:e|es|ed|ing)|certain(?:ly|ty)?|definit(?:e|ely)|undoubtedly|always|never)\b/gi },
  { name: "certain", counted: false, pattern: /\b(?:will|shall)\b/gi },
  { name: "conditional", counted: false, pattern: /\bwould\b/gi },
];
const MODAL_CLASS: Record<string, string> = { may: "tentative", might: "tentative", could: "tentative", should: "advice", must: "obligation", require: "obligation", requires: "obligation", required: "obligation", will: "certain", shall: "certain", would: "conditional" };
const HEAD_SKIP = new Set(["not", "also", "be", "been", "have", "then", "only", "still", "therefore", "now", "however", "never", "always", "first", "in", "turn", "each", "to", "both", "either", "all", "at", "least"]);
const NEGATION = /\b(?:no|not|never|neither|nor|without|cannot)\b|n['’]t\b/gi;

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const stanceWords = (text: string) => STANCE_CLASSES.filter((entry) => entry.counted).flatMap(({ pattern }) => [...text.matchAll(pattern)].map((match) => match[0].toLowerCase()));
const negationCount = (text: string) => count(text, NEGATION);
/** Splitting a sentence can repeat a modal or a negation, so a bounded increase is not a change of meaning. */
const withinIncrease = (source: number, output: number) => output >= source && output <= source + Math.max(1, Math.ceil(source / 2));
/** Short stems so "signing" and "signed", or "submission" and "submitted", anchor to the same verb. */
const stem = (word: string) => word.slice(0, 4);

const LIMITERS = /\b(?:only|at least|at most|no later than|no more than|no fewer than|fewer than|less than|more than|up to|unless|until|except)\b/gi;
const SEQUENCE_MARKERS = /\b(?:first|second|third|fourth|fifth|finally|lastly)\b/gi;
const CAUSAL_LINKS = /\b(?:because|therefore|thus|hence|consequently|as a result|due to|owing to|given that|so that|leads? to|results? in|caus(?:e|es|ed|ing))\b|\bsince\b(?!\s+\d)|(?:[,;]\s+|^|[.!?]\s+)so\b(?!\s+that)/gim;

/** Words that order steps or events inside a sentence. Each occurrence has to survive. */
const ORDER_WORDS = ["then", "next", "first", "finally", "after", "before", "afterwards", "subsequently"];
const SUBJECT_START = "(?:the|this|these|those|that|it|its|they|their|we|our|he|she|there|each|every|some|many|most|all|both|\\p{Lu}[\\p{L}\\p{N}'’-]*)";
/** "…, as the board had agreed" and "…, since it was late": a reason given in a clause of its own. "Such as", "as well as" and "as a result" are something else. */
const CAUSAL_AS = new RegExp(`,\\s+(?:as|since)\\s+${SUBJECT_START}\\s+(?!as\\b)`, "gu");
const MID_CONNECTIVE = /[,;]\s+(?:moreover|furthermore|additionally|however|therefore|thus|consequently|nevertheless|nonetheless|meanwhile|indeed|also|besides)\b/gi;
const JOINING_WORD = /^(?:and|but|or|so|yet|nor|for|while|whereas|although|though|because|since|as|if|unless|until|when|where|which|who|whose|that|then|after|before|once)$/i;

/**
 * Comma splices created by a rewrite: two source sentences that now stand in
 * one output sentence with nothing between them but a comma. The end of the
 * first and the start of the second are found in the output and the text
 * between them is read.
 */
export function commaSplices(input: string, output: string): number {
  const sentences = input.split(/\n+/).flatMap((paragraph) => rhythmSentences(paragraph));
  const lower = output.toLowerCase(); let splices = 0;
  for (let index = 0; index + 1 < sentences.length; index += 1) {
    const end = rhythmWords(sentences[index]!).slice(-3).join(" ").toLowerCase(); const startWords = rhythmWords(sentences[index + 1]!).slice(0, 3);
    if (rhythmWords(sentences[index]!).length < 4 || startWords.length < 3) continue;
    const start = startWords.join(" ").toLowerCase();
    const from = lower.indexOf(end); if (from < 0) continue;
    const to = lower.indexOf(start, from + end.length); if (to < 0 || to - (from + end.length) > 4) continue;
    const between = lower.slice(from + end.length, to);
    if (/^,\s*$/.test(between) && !JOINING_WORD.test(startWords[0]!)) splices += 1;
  }
  return splices;
}

const CONTRAST_LINKS = /\b(?:however|although|though|but|yet|whereas|nevertheless|nonetheless|despite|in contrast|on the other hand|instead)\b/gi;

/**
 * Conditions, enumeration, cause and contrast. A limiter or sequence marker may repeat
 * when a sentence is split but may not vanish; a causal link may not be
 * created, and at most one may be absorbed by restructuring.
 */
export function markerChanges(input: string, output: string): string[] {
  const reasons: string[] = [];
  const listed = (pattern: RegExp) => [...new Set([...input.matchAll(pattern)].map((match) => match[0].trim().toLowerCase().replace(/^[,;.!?]\s*/, "")))].join(", ");
  if (!withinIncrease(count(input, LIMITERS), count(output, LIMITERS))) reasons.push(`A condition or limit changed force. The source limits its claims with: ${listed(LIMITERS) || "nothing"}. Keep each one on its claim and add none.`);
  if (!withinIncrease(count(input, SEQUENCE_MARKERS), count(output, SEQUENCE_MARKERS))) reasons.push(`An enumeration changed. The source numbers its points with: ${listed(SEQUENCE_MARKERS) || "nothing"}. Keep each marker on its point and add none.`);
  const sourceCausal = count(input, CAUSAL_LINKS); const targetCausal = count(output, CAUSAL_LINKS);
  if (targetCausal > sourceCausal) reasons.push(`A cause-and-effect link was created that the source does not state. The source has ${sourceCausal} (${listed(CAUSAL_LINKS) || "none"}). Remove every "because", "since", "so" or "therefore" that joins points the source merely places side by side.`);
  else if (targetCausal < sourceCausal - 1) reasons.push(`Cause-and-effect links were lost. The source states ${sourceCausal}: ${listed(CAUSAL_LINKS)}. Keep each one.`);
  // "First A, then B" says B follows A. Dropping the marker, or putting
  // "moreover" or "however" in its place, says something else.
  const dropped = ORDER_WORDS.filter((word) => { const pattern = new RegExp(`\\b${word}\\b`, "gi"); return count(output, pattern) < count(input, pattern); });
  if (dropped.length) reasons.push(`A sequence marker was dropped or replaced: ${dropped.map((word) => `"${word}"`).join(", ")}. The source orders its steps with it. Keep each one where it is, and never put "moreover", "also" or "however" in its place.`);
  // "As" and "since" after a comma, with a subject following, give a reason. Introducing one invents a cause.
  if (count(output, CAUSAL_AS) > count(input, CAUSAL_AS)) reasons.push('A causal "as" or "since" was introduced: a clause now gives a reason the source does not give. Remove it and state the two points as the source does.');
  // A connective dropped into the middle of a sentence joins two statements the source kept apart.
  if (count(output, MID_CONNECTIVE) > count(input, MID_CONNECTIVE)) reasons.push('A connective was placed in the middle of a sentence ("…, moreover, …") where the source has none. Remove it.');
  const splices = commaSplices(input, output);
  if (splices) reasons.push(`${splices} comma splice${splices === 1 ? " was" : "s were"} created by joining two source sentences with only a comma. Keep them as separate sentences, or join them the way the source joins clauses.`);
  // Setting two points against each other is a claim about how they relate.
  const sourceContrast = count(input, CONTRAST_LINKS);
  if (count(output, CONTRAST_LINKS) > sourceContrast) reasons.push(`A contrast was created that the source does not state. The source has ${sourceContrast} (${listed(CONTRAST_LINKS) || "none"}). Remove every "however", "although", "but" or "yet" placed between points the source merely sets side by side.`);
  return reasons;
}

/**
 * For every modal, the words it governs up to the end of its clause. Used to
 * tell a repeated modal ("should A. It should B.") from a swapped one
 * ("should A" becoming "must A").
 */
interface ModalScope { modal: string; modalClass: string; head: string | undefined; headWord: string | undefined; governed: Set<string>; subject: Set<string>; object: Set<string>; passive: boolean }

function modalScopes(text: string): ModalScope[] {
  return text.split(/[.;:!?\n]+/).flatMap((clause) => {
    // Commas are kept as tokens so the subject and object segments stop at them.
    const words: string[] = clause.toLowerCase().match(/[\p{L}\p{N}]+|,/gu) ?? [];
    return words.flatMap((word, index) => {
      const modalClass = MODAL_CLASS[word];
      if (!modalClass) return [];
      const rest = words.slice(index + 1).filter((token) => token !== ",");
      const headWord = rest.find((candidate) => candidate.length > 2 && !HEAD_SKIP.has(candidate) && !MODAL_CLASS[candidate]);
      const before = words.slice(0, index); const subjectTokens = before.slice(before.lastIndexOf(",") + 1);
      const headIndex = headWord ? words.indexOf(headWord, index + 1) : -1;
      const after = headIndex >= 0 ? words.slice(headIndex + 1) : []; const objectTokens = after.slice(0, after.indexOf(",") >= 0 ? after.indexOf(",") : after.length);
      const content = (tokens: string[]) => new Set(tokens.filter((token) => token.length > 3 || /\d/.test(token)).map(stem));
      return [{ modal: word, modalClass, head: headWord ? stem(headWord) : undefined, headWord, governed: new Set(rest.map(stem)), subject: content(subjectTokens), object: content(objectTokens), passive: words[index + 1] === "be" || (words[index + 1] === "not" && words[index + 2] === "be") }];
    });
  });
}

const shares = (a: Set<string>, b: Set<string>) => [...a].some((token) => b.has(token));

/**
 * Who does what to whom. When a sentence is rebuilt around the same verb in
 * the same voice, what stood before the verb must not end up after it:
 * "45% would support tooling" is not "tooling would support 45%".
 */
function roleReversals(input: string, output: string): string[] {
  const sourceScopes = modalScopes(input);
  return modalScopes(output).flatMap((scope) => {
    const peers = sourceScopes.filter((candidate) => candidate.head && candidate.head === scope.head && candidate.passive === scope.passive);
    const consistent = peers.some((peer) => shares(peer.subject, scope.subject) || (!peer.subject.size && !scope.subject.size));
    const reversed = peers.some((peer) => shares(peer.subject, scope.object) && shares(peer.object, scope.subject));
    return reversed && !consistent ? [`“${scope.modal} ${scope.headWord}” now has its subject and object exchanged, which changes who does what.`] : [];
  });
}

/** Specific, quotable reasons a claim's strength changed. Prompt and user facing; never logged. */
export function stanceChanges(input: string, output: string): string[] {
  const reasons: string[] = [];
  for (const { name, counted, pattern } of STANCE_CLASSES) {
    const source = count(input, pattern); const target = count(output, pattern);
    const words = [...new Set([...output.matchAll(pattern), ...input.matchAll(pattern)].map((match) => match[0].toLowerCase()))].join("/");
    if (source === 0 && target > 0) reasons.push(`“${words}” was introduced; the source makes no ${name} claim.`);
    else if (source > 0 && target === 0) reasons.push(`Every “${words}” was removed; the source qualifies ${source} claim${source === 1 ? "" : "s"} that way.`);
    else if (counted && target < source) reasons.push(`“${words}” qualifies ${source} claim${source === 1 ? "" : "s"} in the source but only ${target} in the output.`);
    else if (counted && !withinIncrease(source, target)) reasons.push(`“${words}” is used ${target} times; the source uses it ${source} times.`);
  }
  const sourceScopes = modalScopes(input);
  const sourceStems = new Set((input.toLowerCase().match(/[\p{L}]+/gu) ?? []).map(stem));
  // A verb the source also uses must be governed by the same class of modal
  // there. A modal on a verb the source left unqualified is a changed claim.
  for (const { modal, modalClass, head, headWord } of modalScopes(output)) {
    if (head && sourceStems.has(head) && !sourceScopes.some((scope) => scope.modalClass === modalClass && scope.governed.has(head))) {
      const original = input.split(/(?<=[.!?])\s+|\n+/).find((sentence) => (sentence.toLowerCase().match(/[\p{L}]+/gu) ?? []).some((word) => stem(word) === head));
      reasons.push(`“${modal} … ${headWord}” is not how the source qualifies that point.${original ? ` The source says: “${original.trim()}”` : ""}`);
    }
  }
  return [...reasons, ...roleReversals(input, output)];
}

export interface Guardrails { firstPerson: boolean; stance: boolean; negation: boolean; warnings: string[]; stanceReasons: string[] }

export function authorshipGuardrails(input: string, output: string): Guardrails {
  const firstPerson = !input.match(FIRST_PERSON)?.length && Boolean(output.match(FIRST_PERSON)?.length);
  const stanceReasons = stanceChanges(input, output); const stance = stanceReasons.length > 0;
  const negation = !withinIncrease(negationCount(input), negationCount(output));
  const warnings = [
    firstPerson ? "Output introduces first-person perspective that is absent from the source." : undefined,
    stance ? "Output materially changes the source's epistemic stance or recommendation strength." : undefined,
    negation ? "Output adds or removes a negation." : undefined,
  ].filter((warning): warning is string => Boolean(warning));
  return { firstPerson, stance, negation, warnings, stanceReasons };
}

const LEADING_FUNCTION_WORDS = new Set("The A An This That These Those In On At For With By From To Under Over Across During Within Through Among Between Both Its Their Each Such Although While When If As Because Since However Therefore Moreover First Second Third Finally It There Here They We He She Our His Her My Your No Not Some Any All Many Most Several But And Or So Yet Then Also Only Without After Before Where Whether Given Despite Until Unless Once Now".split(" "));
const NAME_CONNECTIVES = new Set(["of", "for", "the", "de"]);
/** A full stop after one of these, or after a single initial, does not end a sentence. */
const ABBREVIATIONS = new Set("dr mr mrs ms prof st vs etc no fig inc ltd co eg ie cf al vol pp ed eds".split(" "));
const ACRONYM = /^[A-Z][A-Z0-9]*(?:[-–&][A-Z0-9]+)*$/;
const CAPITALISED = /^\p{Lu}[\p{L}\p{N}'’-]*\p{Ll}[\p{L}\p{N}'’-]*$/u;

interface NameToken { text: string; start: number; end: number; name: boolean; acronym: boolean; connective: boolean; and: boolean; opensSentence: boolean; breakBefore: boolean; breakAfter: boolean }

/**
 * Words of one line, each marked as part of a possible name or not. A line is
 * the widest unit a name can span: nothing here ever looks across a line break.
 */
function nameTokens(line: string): NameToken[] {
  const tokens: NameToken[] = [];
  let sentenceStart = true;
  for (const chunk of line.matchAll(/\S+/g)) {
    const raw = chunk[0]; const offset = chunk.index ?? 0;
    const lead = raw.match(/^[("“‘'[{*_]+/)?.[0].length ?? 0;
    const trail = raw.slice(lead).match(/[)\]}"”’'.,;:!?*_…]+$/)?.[0] ?? "";
    let core = raw.slice(lead, raw.length - trail.length);
    if (!/[\p{L}\p{N}]/u.test(core)) { if (/[.!?:]/.test(raw)) sentenceStart = true; continue; }
    // A possessive belongs to the sentence, not to the name, and ends the name.
    const possessive = /['’]s$/.test(core);
    if (possessive) core = core.slice(0, -2);
    // "UK-supported" and "Nigeria-based" are a name plus an ordinary word.
    const parts = core.split("-"); let kept = parts.length;
    while (kept > 1 && /^\p{Ll}/u.test(parts[kept - 1]!) && !parts.slice(0, kept - 1).some((part) => /^\p{Ll}/u.test(part))) kept -= 1;
    const modifier = kept < parts.length;
    if (modifier) core = parts.slice(0, kept).join("-");
    const acronym = core.length > 1 && ACRONYM.test(core);
    const name = acronym || CAPITALISED.test(core);
    const start = offset + lead;
    tokens.push({ text: core, start, end: start + core.length, name, acronym, connective: NAME_CONNECTIVES.has(core), and: core === "and" || core === "&", opensSentence: sentenceStart, breakBefore: lead > 0, breakAfter: trail.length > 0 || possessive || modifier });
    // "R. A., Lindqvist" and "Dr. Bello" do not start a sentence. "window. The" does.
    const stops = /[.!?:][)\]}"”’'*_]*$/.test(trail); const abbreviation = /^\./.test(trail) && (ABBREVIATIONS.has(core.toLowerCase().replace(/\./g, "")) || /^\p{Lu}$/u.test(core));
    sentenceStart = stops && !abbreviation;
  }
  return tokens;
}

/** Maximal runs of name words on one line, joined only by "of", "for", "the" and "de". */
function nameRuns(tokens: NameToken[]): NameToken[][] {
  const runs: NameToken[][] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (!tokens[index]!.name) continue;
    const run = [tokens[index]!];
    for (;;) {
      const last = run.at(-1)!; if (last.breakAfter) break;
      let next = index + 1;
      while (tokens[next]?.connective && !tokens[next]!.breakBefore && !tokens[next]!.breakAfter) next += 1;
      const candidate = tokens[next];
      if (!candidate?.name || candidate.breakBefore) break;
      run.push(...tokens.slice(index + 1, next + 1)); index = next;
    }
    runs.push(run);
  }
  return runs;
}

const nameCount = (run: NameToken[]) => run.filter((token) => token.name).length;

/**
 * Names, institutions, programme titles and acronyms. Extraction is
 * deliberately conservative and works one line at a time, so the terms of a
 * document are exactly the terms of its sections:
 * - acronyms and figures with a magnitude,
 * - capitalised sequences, which may include acronyms ("Trusted AI") and
 *   an "and" when either side is itself a multi-word name,
 * - a single capitalised word only where it stands inside a sentence. A word
 *   that merely opens a sentence, a line or a clause after a colon is not a name.
 */
export function extractProtectedTerms(text: string): string[] {
  const terms = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    for (const match of line.matchAll(/\b[A-Z][A-Z0-9]+(?:[-–][A-Z0-9]+)*\b/g)) terms.add(match[0]);
    // A figure's magnitude and currency prefix are part of the figure: "US$5 million" is not "$5 billion".
    for (const match of line.matchAll(/(?:[A-Z]{2,3})?[$€£¥]?[ \t]?\d[\d,.]*[ \t](?:thousand|million|billion|trillion)\b/g)) terms.add(match[0].trim());
    const tokens = nameTokens(line);
    const merged: NameToken[][] = [];
    for (const run of nameRuns(tokens)) {
      const previous = merged.at(-1);
      const between = previous ? tokens.slice(tokens.indexOf(previous.at(-1)!) + 1, tokens.indexOf(run[0]!)) : [];
      // "Clean Networks and Resilient Supply Partnership" is one name. "Ghana and Kenya" is two.
      if (previous && between.length === 1 && between[0]!.and && !between[0]!.breakBefore && !between[0]!.breakAfter && !previous.at(-1)!.breakAfter && !run[0]!.breakBefore && Math.max(nameCount(previous), nameCount(run)) >= 2) previous.push(between[0]!, ...run);
      else merged.push([...run]);
    }
    for (const run of merged) {
      let opens = run[0]!.opensSentence;
      // "The", "On", "Both" and the like open a sentence and are not part of the name that follows.
      while (run.length > 1 && LEADING_FUNCTION_WORDS.has(run[0]!.text)) { run.shift(); while (run.length > 1 && !run[0]!.name) run.shift(); opens = false; }
      if (run.length > 1) { terms.add(line.slice(run[0]!.start, run.at(-1)!.end)); continue; }
      const word = run[0]!;
      if (word.acronym || LEADING_FUNCTION_WORDS.has(word.text)) continue;
      if (!opens || /\p{Ll}\p{Lu}/u.test(word.text)) terms.add(word.text);
    }
  }
  // A single word that only ever occurs inside a longer protected term adds nothing. Acronyms always stand on their own.
  return [...terms].filter((term) => term.length > 1 && !(!/\s/.test(term) && !ACRONYM.test(term) && [...terms].some((other) => other !== term && other.split(/\s+/).includes(term))));
}

/**
 * A term that opened a source sentence may legitimately lose its capital when
 * the sentence is recast, so its first letter is compared case-insensitively.
 */
export function missingProtectedTerms(input: string, output: string): string[] {
  return extractProtectedTerms(input).filter((term) => !output.includes(term) && !output.includes(term.charAt(0).toLowerCase() + term.slice(1)));
}

const CONTENT_WORD = /[\p{L}][\p{L}'’-]{3,}/gu;
const stems = (text: string) => new Set((text.toLowerCase().match(CONTENT_WORD) ?? []).map((word) => word.slice(0, 5)));

/** Share of the source's content vocabulary (crudely stemmed) that is still present. */
export function contentCoverage(input: string, output: string): number {
  const source = stems(input); const target = stems(output);
  return source.size ? [...source].filter((stem) => target.has(stem)).length / source.size : 1;
}

export const MIN_CONTENT_COVERAGE = .45;
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export interface SafetyReport {
  valid: boolean;
  protectedFactFailures: number;
  protectedTermFailures: number;
  registerViolations: number;
  semanticHardFailures: number;
  /** Voice, list order, conjunction chains, labels, mood and length. */
  formViolations: number;
  /** Every gate that refused the output, as codes. Safe to log. */
  gates: string[];
  voice: VoiceComparison;
  contentCoverage: number;
  /** User-facing review notes. May quote the draft, so they are returned to the writer but never logged. */
  warnings: string[];
  /** Corrective notes for the next model pass. Prompt-only; never logged. */
  corrections: string[];
}

export type SafetyOptions = FormOptions;

export function assessSafety(input: string, output: string, options: SafetyOptions = {}): SafetyReport {
  const form = assessForm(input, output, options);
  const facts = compareProtectedFacts(input, output);
  const guardrails = authorshipGuardrails(input, output);
  const missingTerms = missingProtectedTerms(input, output);
  const coverage = contentCoverage(input, output);
  const markers = markerChanges(input, output);
  const sourceWords = words(input); const lengthRatio = words(output) / Math.max(1, sourceWords);
  // Very short passages legitimately change length a lot; longer ones do not
  // lose a third of their words or grow by half without dropping or inventing content.
  // The form gates hold length to about a tenth. This older bound stays as the semantic one.
  const lengthDrift = sourceWords >= 20 && (lengthRatio < .65 || lengthRatio > 1.5);
  const drift = sourceWords >= 20 && coverage < MIN_CONTENT_COVERAGE;
  const semanticHardFailures = [guardrails.stance, guardrails.negation, lengthDrift, drift].filter(Boolean).length + markers.length;
  const markerGate = (reason: string) => reason.includes("comma splice") ? "COMMA_SPLICE" : reason.includes('causal "as"') ? "CAUSAL_AS" : reason.includes("middle of a sentence") ? "MID_CONNECTIVE" : reason.includes("sequence marker") ? "SEQUENCE" : reason.includes("contrast") ? "CONTRAST" : reason.includes("link was created") ? "CAUSE_ADDED" : reason.includes("links were lost") ? "CAUSE_LOST" : reason.includes("condition or limit") ? "LIMIT" : "ENUMERATION";
  const gates = [...new Set([facts.valid ? undefined : "FACT", missingTerms.length ? "NAME" : undefined, guardrails.firstPerson ? "FIRST_PERSON" : undefined, guardrails.stance ? "STANCE" : undefined, guardrails.negation ? "NEGATION" : undefined, ...markers.map(markerGate), lengthDrift ? "LENGTH" : undefined, drift ? "COVERAGE" : undefined, ...form.gates].filter((gate): gate is string => Boolean(gate)))];
  const warnings = [
    ...facts.warnings.map((warning) => warning.message),
    ...missingTerms.map((term) => `Protected name or term “${term}” is missing from the output.`),
    ...guardrails.warnings,
    ...markers,
    lengthDrift ? "Output length differs too much from the source to have kept the same content." : undefined,
    drift ? "Output no longer covers enough of the source's content." : undefined,
    ...form.warnings,
  ].filter((warning): warning is string => Boolean(warning));
  const corrections = [
    ...facts.warnings.map((warning) => warning.kind === "added" ? `Remove “${warning.output}”: it is not in the source.` : `Restore “${warning.input}” exactly as written in the source.`),
    ...missingTerms.map((term) => `Restore the name or term “${term}” exactly.`),
    guardrails.firstPerson ? "Remove every first-person word (I, we, my, our): the source has none." : undefined,
    ...guardrails.stanceReasons.map((reason) => `A claim's strength changed: ${reason} Qualify each claim exactly as strongly as the source does.`),
    ...markers,
    guardrails.negation ? "A negation was dropped or added. Every negated statement in the source stays negated, and nothing else becomes negated." : undefined,
    lengthDrift ? (lengthRatio < 1 ? "Content was dropped: carry every point of the source." : "Content was added: say only what the source says.") : undefined,
    drift ? "Too much of the source's subject matter is gone: keep its terminology and every point it makes." : undefined,
    ...form.corrections,
  ].filter((note): note is string => Boolean(note));
  return { valid: facts.valid && missingTerms.length === 0 && !guardrails.firstPerson && semanticHardFailures === 0 && form.violations === 0, protectedFactFailures: facts.warnings.length, protectedTermFailures: missingTerms.length, registerViolations: guardrails.firstPerson ? 1 : 0, semanticHardFailures, formViolations: form.violations, gates, voice: form.voice, contentCoverage: coverage, warnings, corrections };
}

const DEMONSTRATIVE_OPENING = /^(?:this|these|that|those|it)\b(?:\s+(?:includes?|means|is|are|was|were|route|approach|work|also))?/i;
/** Runs of neighbouring sentences that open with the same demonstrative ("This includes … This includes …", "This … This …"). */
export function repeatedDemonstrativeOpenings(text: string): number {
  let repeats = 0;
  for (const paragraph of text.split(/\n+/)) {
    const openings = rhythmSentences(paragraph).map((sentence) => sentence.match(DEMONSTRATIVE_OPENING)?.[0].toLowerCase().split(/\s+/)[0]);
    openings.forEach((opening, index) => { if (index > 0 && opening && opening === openings[index - 1] && opening !== "it") repeats += 1; });
  }
  return repeats;
}

const contentWords = (sentence: string) => rhythmWords(sentence).map((word) => word.toLowerCase()).filter((word) => word.length > 3);
/** Sentences of fewer than six words that only repeat what the end of the previous sentence already said. */
export function tailRestatements(text: string): number {
  let restatements = 0;
  for (const paragraph of text.split(/\n+/)) {
    const sentences = rhythmSentences(paragraph);
    sentences.forEach((sentence, index) => {
      const words = rhythmWords(sentence); const content = contentWords(sentence);
      if (index === 0 || words.length >= 6 || !content.length) return;
      const tail = new Set(rhythmWords(sentences[index - 1]!).slice(-14).map((word) => word.toLowerCase()));
      if (content.filter((word) => tail.has(word)).length >= Math.ceil(content.length / 2)) restatements += 1;
    });
  }
  return restatements;
}

/**
 * Mechanical faults in a candidate. With the source given, the two faults that
 * come from over-splitting are counted only where the rewrite added them.
 */
export function fluencyPenalty(candidate: string, source?: string): { score: number; warnings: string[] } {
  const warnings: string[] = [];
  const repeatedWords = (candidate.match(/\b(\w+)\s+\1\b/gi) ?? []).length;
  const doubledPunctuation = (candidate.match(/\.\s*\./g) ?? []).length;
  const missingApostrophes = (candidate.match(/\b(?:hasnt|havent|hadnt|isnt|arent|wasnt|werent|dont|doesnt|didnt|cant|couldnt|shouldnt|wouldnt|wont)\b/gi) ?? []).length;
  const conjunctionChains = (candidate.match(/\b(and|or)\b[^,.;:\n]{0,45}\b\1\b[^,.;:\n]{0,45}\b\1\b/gi) ?? []).length;
  const casualFillers = (candidate.match(/\b(?:I think|I guess|I can say|my experience|you know|kind of|sort of)\b/gi) ?? []).length;
  const demonstratives = Math.max(0, repeatedDemonstrativeOpenings(candidate) - (source === undefined ? 0 : repeatedDemonstrativeOpenings(source)));
  const restatements = Math.max(0, tailRestatements(candidate) - (source === undefined ? 0 : tailRestatements(source)));
  if (missingApostrophes) warnings.push("Output contains a contraction with a missing apostrophe.");
  if (conjunctionChains) warnings.push("Output mechanically repeats conjunctions in a list or clause chain.");
  if (casualFillers) warnings.push("Output contains conversational filler or a personal aside.");
  if (demonstratives) warnings.push("Neighbouring sentences open with the same \"This\". Join each follow-on sentence back onto the sentence it continues.");
  if (restatements) warnings.push("A very short sentence only repeats the end of the sentence before it. Fold it back in.");
  return { score: Math.max(0, 100 - repeatedWords * 20 - doubledPunctuation * 25 - missingApostrophes * 30 - conjunctionChains * 18 - casualFillers * 25 - demonstratives * 15 - restatements * 15), warnings };
}

/**
 * The content that must survive, extracted deterministically from the source.
 * Handing the model a short checklist makes preservation cheap, so it does not
 * have to protect content by leaving whole sentences untouched.
 */
export function buildContentLedger(source: string): string {
  const unique = (values: string[]) => [...new Set(values)];
  const facts = unique(extractProtectedFacts(source).map((fact) => fact.value));
  const terms = extractProtectedTerms(source);
  const stance = stanceWords(source);
  const counts = unique(stance).map((word) => `${word} ×${stance.filter((item) => item === word).length}`);
  const negations = negationCount(source);
  return [
    "CONTENT LEDGER (extracted from the passage; everything here must appear in your output exactly as written)",
    `- Figures, dates, citations, quotations, URLs: ${facts.join(" | ") || "none"}`,
    `- Names, institutions, programmes, acronyms: ${terms.join(" | ") || "none"}`,
    `- Certainty and recommendation words: ${counts.join(", ") || "none in the source, so add none"}. Each stays on the claim it qualifies. None may be dropped, swapped for another, or added to a claim that had none. When a sentence is split, its modal may be repeated.`,
    `- Negations (no, not, never, without, cannot, n't): ${negations} in the source. Every negated statement stays negated; nothing else becomes negated.`,
    `- Limits and conditions (${[...new Set([...source.matchAll(LIMITERS)].map((match) => match[0].toLowerCase()))].join(", ") || "none"}): each stays on its claim with the same force. "only if" never becomes "if".`,
    `- Numbering of points (${[...new Set([...source.matchAll(SEQUENCE_MARKERS)].map((match) => match[0].toLowerCase()))].join(", ") || "none"}): keep each marker on its point.`,
    `- Cause-and-effect links: the source states ${count(source, CAUSAL_LINKS)}. Do not create a "because", "since", "so" or "therefore" between points the source merely places side by side, and do not drop one it states.`,
    "Everything not on this ledger is expression, and expression is what you are here to change.",
  ].join("\n");
}
