#!/usr/bin/env node
/**
 * Writes a metadata-only run record from a /api/transform response.
 *
 *   node research/scripts/record-run.mjs --label real-note-single --response response.json \
 *     [--environment production] [--document "private benchmark, single line breaks"] \
 *     [--writer "owner profile"] [--commit <hash>] [--worker-version <id>] [--date YYYY-MM-DD] [--notes "..."]
 *
 * Only the fields listed below are copied, and only numbers, booleans and
 * known labels. The rewritten text and the review warnings (which quote the
 * draft) are never written. The repository is public.
 */
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs, []));
if (!args.label || !args.response) { console.error("Usage: record-run.mjs --label <name> --response <file> [--environment] [--document] [--writer] [--commit] [--worker-version] [--date]"); process.exit(1); }

const response = JSON.parse(readFileSync(args.response, "utf8"));
const number = (value) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
const numbers = (object, keys) => Object.fromEntries(keys.map((key) => [key, number(object?.[key])]).filter(([, value]) => value !== undefined));
// "below_movement_floor" is the outcome used before 1 December 2026, kept so older responses still record.
const OUTCOMES = ["transformed", "close_to_source", "kept_as_source", "below_movement_floor", "preserved"];
const KEPT_REASONS = ["NO_MODEL_OUTPUT", "NO_SAFE_CANDIDATE", "GLOBAL_VALIDATION", "FAITHFULNESS", "COVERAGE"];
const CLOSE_REASONS = ["VERBATIM", "STYLE_JUDGE", "FAITHFULNESS_REVERTED", "MOSTLY_VERBATIM", "STYLE_TIE", "ONE_VOICE"];
const GATES = ["FACT", "NAME", "FIRST_PERSON", "STANCE", "NEGATION", "SEQUENCE", "COMMA_SPLICE", "CAUSAL_AS", "MID_CONNECTIVE", "CONTRAST", "CAUSE_ADDED", "CAUSE_LOST", "LIMIT", "ENUMERATION", "LENGTH", "COVERAGE", "SENTENCE_COVERAGE", "BOUNDARIES", "OVER_SPLIT", "PARAGRAPHS", "VOICE", "LIST_ORDER", "CONJUNCTION_CHAIN", "LABEL", "MOOD", "SCORING_ERROR"];
const FAITHFULNESS_STATUS = ["checked", "unchecked", "not_needed"];
const FAITHFULNESS_KINDS = ["new_assertion", "agent", "strength", "examples", "cause_condition_qualifier", "connective", "pronoun", "dropped", "other"];
const JUDGE_WINNERS = ["candidate", "source", "tie", "unavailable"];
const REASONS = ["LOW_MOVEMENT", "LOW_STRUCTURAL_MOVEMENT", "SOURCE_SENTENCES_RETAINED"];
const label = (value, allowed) => allowed.includes(value) ? value : undefined;
const short = (value) => typeof value === "string" ? value.slice(0, 120) : undefined;
const git = () => { try { return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim(); } catch { return undefined; } };

const record = {
  label: args.label.replace(/[^a-z0-9-]/gi, "-"),
  date: args.date ?? new Date().toISOString().slice(0, 10),
  commit: args.commit ?? git(),
  workerVersion: args["worker-version"],
  environment: short(args.environment),
  document: short(args.document),
  writer: short(args.writer),
  status: response.error ? "failed" : "completed",
  errorCode: /^[A-Z_]+$/.test(response.code ?? "") ? response.code : undefined,
  model: /^@cf\/[\w./-]+$/.test(response.model ?? "") ? response.model : undefined,
  judgeModel: /^@cf\/[\w./-]+$/.test(response.judgeModel ?? "") ? response.judgeModel : undefined,
  neuronsByModel: response.spent ? Object.fromEntries(Object.entries(response.spent).filter(([name]) => /^@cf\/[\w./-]+$/.test(name)).map(([name, value]) => [name, numbers(value, ["calls", "neurons", "inputTokens", "outputTokens"])])) : undefined,
  profileVersion: number(response.profileVersion),
  profileConfidence: number(response.profileConfidence),
  fingerprintVersion: number(response.fingerprintVersion),
  wallTimeMs: number(response.wallTimeMs),
  modelCalls: number(response.modelCalls),
  neurons: number(response.neurons),
  notes: short(args.notes),
  wordCounts: numbers(response.wordCounts, ["source", "output"]),
  belowMovementFloor: typeof response.belowMovementFloor === "boolean" ? response.belowMovementFloor : undefined,
  closeToSource: typeof response.closeToSource === "boolean" ? response.closeToSource : undefined,
  passive: response.passive ? numbers(response.passive, ["source", "output", "writer"]) : undefined,
  evidence: response.evidence ? {
    available: numbers(response.evidence.available, ["words", "excerpts", "sources", "formalWords", "informalWords"]), sent: numbers(response.evidence.sent, ["words", "excerpts", "formalWords", "informalWords"]),
    words: response.evidence.words ? { written: numbers(response.evidence.words.written, ["formal", "informal"]), edited: numbers(response.evidence.words.edited, ["formal", "informal"]), spoken: number(response.evidence.words.spoken) } : undefined,
    thinkingObservations: number(response.evidence.thinkingObservations),
    thinkingProfile: label(response.evidence.thinkingProfile, ["present", "missing", "empty", "none"]),
    pairs: response.evidence.pairs ? { available: numbers(response.evidence.pairs.available, ["total", "formal", "informal", "spoken", "natural"]), sent: numbers(response.evidence.pairs.sent, ["pairs", "formal", "informal", "sectionsWithPairs"]) } : undefined,
    rhythm: response.evidence.rhythm ? { basis: label(response.evidence.rhythm.basis, ["matching_register", "combined", "source_draft"]), register: label(response.evidence.rhythm.register, ["formal", "informal"]), sentenceCount: number(response.evidence.rhythm.sentenceCount), quantiles: response.evidence.rhythm.quantiles ? numbers(response.evidence.rhythm.quantiles, ["p10", "p25", "p50", "p75", "p90"]) : undefined, shortSentenceShare: number(response.evidence.rhythm.shortSentenceShare) } : undefined,
  } : undefined,
  // A saved held-out report can be recorded with the same script: pass it as the response.
  heldOut: response.heldOut ?? (typeof response.overlapGain === "number" ? response : undefined) ? { status: label((response.heldOut ?? response).status, ["completed", "too_few_pairs", "no_conversions"]), ...numbers(response.heldOut ?? response, ["pairs", "heldOut", "converted", "overlapGeneric", "overlapConverted", "overlapGain", "improved", "rhythmGeneric", "rhythmConverted", "modelCalls", "neurons"]) } : undefined,
  oneVoice: response.oneVoice ? { basis: label(response.oneVoice.basis, ["unchanged_sections", "source_document"]), reference: numbers(response.oneVoice.reference, ["sentences", "median", "shortShare"]), ...numbers(response.oneVoice, ["outliers", "harmonised", "returnedSource"]) } : undefined,
  corpusFilter: response.corpus ? { ...numbers(response.corpus, ["wordsBefore", "wordsAfter"]), dropped: numbers(response.corpus.dropped, ["heading", "list", "table", "caption", "reference", "short", "no_sentence_end"]), before: { quantiles: numbers(response.corpus.before.quantiles, ["p10", "p25", "p50", "p75", "p90"]), shortSentenceShare: number(response.corpus.before.shortSentenceShare) }, after: { quantiles: numbers(response.corpus.after.quantiles, ["p10", "p25", "p50", "p75", "p90"]), shortSentenceShare: number(response.corpus.after.shortSentenceShare) } } : undefined,
  retried: typeof response.retried === "boolean" ? response.retried : undefined,
  movement: response.movement ? { ...numbers(response.movement, ["sentenceRetention", "exactSentenceRetention", "lexicalChange", "clauseOrderChange", "boundaryChange", "openingChange", "paragraphRestructure", "structuralScore", "movementScore"]), tooLightReasons: (response.movement.tooLightReasons ?? []).map((reason) => label(reason, REASONS)).filter(Boolean) } : undefined,
  sections: Array.isArray(response.sections) ? response.sections.map((section) => ({
    ...numbers(section, ["index", "wordCount", "outputWordCount", "modelCalls"]), hasHeading: Boolean(section.hasHeading), outcome: label(section.outcome, OUTCOMES), keptReason: label(section.keptReason, KEPT_REASONS), closeReason: label(section.closeReason, CLOSE_REASONS),
    scores: section.scores ? numbers(section.scores, ["meaning", "style", "fluency", "movement", "total"]) : undefined,
    passive: section.passive ? numbers(section.passive, ["source", "output", "writer"]) : undefined,
    faithfulness: section.faithfulness ? { status: label(section.faithfulness.status, FAITHFULNESS_STATUS), ...numbers(section.faithfulness, ["flagged", "revertedSentences"]), kinds: (section.faithfulness.kinds ?? []).map((kind) => label(kind, FAITHFULNESS_KINDS)).filter(Boolean) } : undefined,
    styleJudge: section.styleJudge ? { winner: label(section.styleJudge.winner, JUDGE_WINNERS), confidence: number(section.styleJudge.confidence) } : undefined,
    coverage: section.coverage ? { status: label(section.coverage.status, ["passed", "failed", "not_rewritten"]), ...numbers(section.coverage, ["missing", "misplaced", "outOfOrder", "shortBy"]) } : undefined,
    refusedGates: Array.isArray(section.refusedGates) ? section.refusedGates.map((gate) => label(gate, GATES)).filter(Boolean) : undefined,
    voiceAlignment: section.voiceAlignment ? { action: label(section.voiceAlignment.action, ["harmonised", "returned_source"]), before: numbers(section.voiceAlignment.before, ["sentences", "median", "shortShare"]), after: numbers(section.voiceAlignment.after, ["sentences", "median", "shortShare"]) } : undefined,
  })) : undefined,
};

const directory = join(dirname(fileURLToPath(import.meta.url)), "..", "runs");
mkdirSync(directory, { recursive: true });
const file = join(directory, `${record.date}-${record.label}.json`);
writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
console.log(file);
