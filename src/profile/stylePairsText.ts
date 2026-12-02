import { PROTOCOL_SEEDS, protocolVerdict, type HeadToHead } from "./protocol";

export interface PairCounts { total: number; formal: number; informal: number; spoken: number; natural: number }
export interface HeldOut { status: string; heldOut: number; converted: number; overlapGeneric: number; overlapConverted: number; improved: number }
export interface PairStatus { built: boolean; counts: PairCounts; builtAt?: string; stale: boolean; heldOut?: HeldOut }

const dateLabel = (value?: string) => { if (!value) return ""; const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The status line: how many pairs there are, of which kinds, and whether they are current. Counts only. */
export function pairStatusLine(status: PairStatus | undefined): string {
  if (!status || !status.counts.total) return "No style pairs have been built yet.";
  const { counts } = status;
  const kinds = [counts.formal ? `${counts.formal} formal` : "", counts.informal ? `${counts.informal} informal` : "", counts.spoken ? `${counts.spoken} spoken` : ""].filter(Boolean).join(", ");
  return `${plural(counts.total, "pair")}${kinds ? `: ${kinds}` : ""}.${status.builtAt ? ` Built ${dateLabel(status.builtAt)}.` : ""}${status.stale ? " Out of date." : ""}`;
}

/** One sentence for the held-out check. Numbers only. */
export function heldOutLine(report: HeldOut | undefined): string {
  if (!report) return "";
  if (report.status === "too_few_pairs") return "Held-out check: there are too few written pairs to hold any back yet.";
  if (report.status !== "completed") return "Held-out check: no passage could be converted. Please try again later.";
  return `Held-out check: generic ${report.overlapGeneric.toFixed(2)}, converted ${report.overlapConverted.toFixed(2)}, ${report.improved} of ${report.converted} closer to your writing.`;
}

export interface ConditionScore { converted: number; charNgram: number; closer: { wordOverlap: number; charNgram: number; functionWords: number } }
export interface ConditionsReport { status: string; seed: number; passages: number; heldSources: number; generic: { charNgram: number }; conditions: Partial<Record<"exemplars" | "checklist" | "traces", ConditionScore>>; comparisons?: { tracesOverChecklist?: HeadToHead; checklistOverExemplars?: HeadToHead } }

/** The three-condition check in one sentence of numbers: closeness to your own writing by shared character sequences, and how many passages moved closer. */
export function conditionsLine(report: ConditionsReport | undefined): string {
  if (!report) return "";
  if (report.status === "too_few_sources") return "Three-condition check: there are too few separate pieces of your writing to hold one back.";
  if (report.status !== "completed") return "Three-condition check: the model did not answer.";
  const part = (name: "exemplars" | "checklist" | "traces", label: string) => { const score = report.conditions[name]; return score ? `${label} ${score.charNgram.toFixed(2)} (${score.closer.charNgram} of ${score.converted} closer)` : `${label} not run`; };
  return `Three-condition check on ${report.passages} held-out ${report.passages === 1 ? "passage" : "passages"}, seed ${report.seed}: generic ${report.generic.charNgram.toFixed(2)}, ${part("exemplars", "exemplars")}, ${part("checklist", "checklist")}, ${part("traces", "traces")}.`;
}

const VERDICTS = { support: "supported", negative: "not supported", incomplete: "not decided, a run is missing" } as const;
const wins = (result: HeadToHead | undefined) => result ? `${result.wins.wordOverlap}, ${result.wins.charNgram} and ${result.wins.functionWords} of ${result.passages}` : "not run";

/** The outcome under the protocol's rule, once both seeds have run. Numbers and the verdict only. */
export function verdictLine(reports: ConditionsReport[]): string {
  if (!reports.length) return "";
  const perSeed = PROTOCOL_SEEDS.map((seed) => { const run = reports.find((report) => report.seed === seed); return `seed ${seed}: traces closer than checklist on ${wins(run?.comparisons?.tracesOverChecklist)} passages, checklist closer than exemplars on ${wins(run?.comparisons?.checklistOverExemplars)}`; }).join(". ");
  return `Passages won by word overlap, character sequences and function words. ${perSeed}. Traces over checklist: ${VERDICTS[protocolVerdict(reports, "tracesOverChecklist")]}. Checklist over exemplars: ${VERDICTS[protocolVerdict(reports, "checklistOverExemplars")]}.`;
}
