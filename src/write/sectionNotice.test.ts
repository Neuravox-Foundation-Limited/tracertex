import { describe, expect, it } from "vitest";
import { sectionNotice, type SectionReport } from "./sectionNotice";

const section = (index: number, outcome: SectionReport["outcome"]): SectionReport => ({ index, hasHeading: true, wordCount: 100, outcome, modelCalls: 2 });

// Defect 6: the writer is told plainly when part of the document was not rewritten.
describe("section notice", () => {
  it("says nothing when every prose section was transformed", () => {
    expect(sectionNotice([section(0, "preserved"), section(1, "transformed"), section(2, "transformed"), section(3, "preserved")])).toBe("");
    expect(sectionNotice(undefined)).toBe("");
  });

  it("counts sections kept as source against prose sections only", () => {
    const report = [section(0, "preserved"), ...[1, 2, 3, 4].map((index) => section(index, "transformed")), section(5, "kept_as_source"), section(6, "kept_as_source"), section(7, "preserved")];
    expect(sectionNotice(report)).toBe("2 of 6 sections were left unchanged because a safe rewrite was not found.");
  });

  it("treats sections left as written as a result, and asks for a close read of unchecked ones", () => {
    expect(sectionNotice([section(0, "transformed"), section(1, "close_to_source")])).toBe("1 of 2 sections already read like your writing and was left as written or nearly so.");
    expect(sectionNotice([section(0, "close_to_source"), section(1, "close_to_source"), section(2, "kept_as_source")])).toBe("2 of 3 sections already read like your writing and were left as written or nearly so. 1 of 3 sections was left unchanged because a safe rewrite was not found.");
    expect(sectionNotice([section(0, "kept_as_source")])).toBe("1 of 1 section was left unchanged because a safe rewrite was not found.");
    expect(sectionNotice([{ ...section(0, "transformed"), faithfulness: { status: "unchecked" } }, { ...section(1, "transformed"), faithfulness: { status: "checked" } }])).toBe("1 rewritten section could not be given the full meaning check. Please read it closely.");
  });

  it("says so when the AI service, not the rewrite, is why sections were left", () => {
    const report = [section(0, "transformed"), section(1, "kept_as_source")];
    expect(sectionNotice(report, { AI_QUOTA_EXHAUSTED: 1 })).toBe("1 of 2 sections was left unchanged because a safe rewrite was not found. The AI allowance ran out before every section was done. Please try the rest again later.");
    expect(sectionNotice([section(0, "transformed")], { AI_REQUEST_FAILED: 2 })).toBe("The AI service failed on part of this draft. Please try again in a few minutes.");
    expect(sectionNotice([section(0, "transformed")], {})).toBe("");
  });
});
