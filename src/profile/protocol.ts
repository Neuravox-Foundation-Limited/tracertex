/**
 * The decision rule of the controlled test, as fixed in research/README.md on
 * 2 December 2026 before any result existed. Seeds, measures and thresholds
 * here are not to be changed after a result has been seen. A later change is
 * recorded in the research log as a dated deviation.
 */

/** The two seeds of the protocol. Each holds back a fixed set of sources. */
export const PROTOCOL_SEEDS = [20261202, 20261203] as const;

export const PROTOCOL_MEASURES = ["wordOverlap", "charNgram", "functionWords"] as const;
export type ProtocolMeasure = typeof PROTOCOL_MEASURES[number];

/** One condition against another on the same held-out passages: on how many passages the first came closer to the writer's own text, by each measure. A tie is not a win. */
export interface HeadToHead { passages: number; wins: Record<ProtocolMeasure, number> }
export interface ProtocolRun { status: string; seed: number; comparisons?: { tracesOverChecklist?: HeadToHead; checklistOverExemplars?: HeadToHead } }

export type Verdict = "support" | "negative" | "incomplete";

/** A comparison is won in one run when a majority of the held-out passages are closer on at least two of the three measures. */
export const wonRun = (result: HeadToHead | undefined): boolean => Boolean(result && result.passages > 0 && PROTOCOL_MEASURES.filter((name) => result.wins[name] * 2 > result.passages).length >= 2);

/**
 * Support needs the comparison won under both protocol seeds. Anything else
 * is a negative result, a tie included. A missing or failed run leaves the
 * verdict incomplete: it is never read as support or as a negative.
 */
export function protocolVerdict(runs: ProtocolRun[], comparison: "tracesOverChecklist" | "checklistOverExemplars"): Verdict {
  const bySeed = PROTOCOL_SEEDS.map((seed) => runs.find((run) => run.seed === seed && run.status === "completed"));
  if (bySeed.some((run) => !run?.comparisons?.[comparison])) return "incomplete";
  return bySeed.every((run) => wonRun(run!.comparisons![comparison])) ? "support" : "negative";
}
