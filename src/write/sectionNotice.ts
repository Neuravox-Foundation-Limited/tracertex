export interface SectionReport { index: number; hasHeading: boolean; wordCount: number; outcome: "transformed" | "kept_as_source" | "below_movement_floor" | "preserved"; modelCalls: number }

/**
 * One plain sentence about sections that were not fully rewritten. Headers and
 * reference lists are never rewritten, so they are not counted. Empty when
 * every section was transformed.
 */
export function sectionNotice(report: SectionReport[] | undefined, belowMovementFloor = false): string {
  const prose = (report ?? []).filter((section) => section.outcome !== "preserved");
  const kept = prose.filter((section) => section.outcome === "kept_as_source").length;
  const light = prose.filter((section) => section.outcome === "below_movement_floor").length;
  const total = prose.length; const plural = total === 1 ? "section" : "sections";
  const parts: string[] = [];
  if (kept) parts.push(`${kept} of ${total} ${plural} ${kept === 1 ? "was" : "were"} left unchanged because a safe rewrite was not found.`);
  if (light) parts.push(`${light} of ${total} ${plural} changed only lightly.`);
  if (!parts.length && belowMovementFloor) parts.push("This version stays close to your original draft.");
  return parts.join(" ");
}
