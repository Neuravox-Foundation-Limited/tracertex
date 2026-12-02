export interface SectionReport { index: number; hasHeading: boolean; wordCount: number; outcome: "transformed" | "close_to_source" | "kept_as_source" | "preserved"; modelCalls: number; faithfulness?: { status: "checked" | "unchecked" | "not_needed" } }

/**
 * Plain sentences about sections that came back as the source. Headers and
 * reference lists are never rewritten, so they are not counted. Empty when
 * every section was rewritten and checked.
 */
export function sectionNotice(report: SectionReport[] | undefined, aiFailures: Record<string, number> = {}): string {
  const prose = (report ?? []).filter((section) => section.outcome !== "preserved");
  const kept = prose.filter((section) => section.outcome === "kept_as_source").length;
  const close = prose.filter((section) => section.outcome === "close_to_source").length;
  const unchecked = prose.filter((section) => section.outcome === "transformed" && section.faithfulness?.status === "unchecked").length;
  const total = prose.length; const plural = total === 1 ? "section" : "sections";
  const parts: string[] = [];
  if (close) parts.push(`${close} of ${total} ${plural} already read like your writing and ${close === 1 ? "was" : "were"} left as written or nearly so.`);
  if (kept) parts.push(`${kept} of ${total} ${plural} ${kept === 1 ? "was" : "were"} left unchanged because a safe rewrite was not found.`);
  if (unchecked) parts.push(`${unchecked} rewritten ${unchecked === 1 ? "section" : "sections"} could not be given the full meaning check. Please read ${unchecked === 1 ? "it" : "them"} closely.`);
  // Sections left unchanged because the AI service failed part way through are a different matter from an unsafe rewrite.
  if (aiFailures.AI_QUOTA_EXHAUSTED) parts.push("The AI allowance ran out before every section was done. Please try the rest again later.");
  else if (Object.values(aiFailures).some((count) => count > 0)) parts.push("The AI service failed on part of this draft. Please try again in a few minutes.");
  return parts.join(" ");
}
