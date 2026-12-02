import { describe, expect, it } from "vitest";
import { conditionsLine, heldOutLine, pairStatusLine } from "./stylePairsText";

const counts = { total: 0, formal: 0, informal: 0, spoken: 0, natural: 0 };

describe("style pairs wording", () => {
  it("says so when nothing has been built", () => {
    expect(pairStatusLine(undefined)).toBe("No style pairs have been built yet.");
    expect(pairStatusLine({ built: false, counts, stale: true })).toBe("No style pairs have been built yet.");
  });

  it("gives the counts by kind and flags pairs that are out of date", () => {
    expect(pairStatusLine({ built: true, counts: { total: 30, formal: 20, informal: 4, spoken: 6, natural: 0 }, stale: false })).toBe("30 pairs: 20 formal, 4 informal, 6 spoken.");
    expect(pairStatusLine({ built: true, counts: { ...counts, total: 1, formal: 1 }, stale: true })).toBe("1 pair: 1 formal. Out of date.");
  });

  it("puts the held-out check in one sentence of numbers", () => {
    expect(heldOutLine({ status: "completed", heldOut: 5, converted: 5, overlapGeneric: .52, overlapConverted: .613, improved: 4 })).toBe("Held-out check: generic 0.52, converted 0.61, 4 of 5 closer to your writing.");
    expect(heldOutLine({ status: "too_few_pairs", heldOut: 0, converted: 0, overlapGeneric: 0, overlapConverted: 0, improved: 0 })).toContain("too few written pairs");
    expect(heldOutLine({ status: "no_conversions", heldOut: 3, converted: 0, overlapGeneric: 0, overlapConverted: 0, improved: 0 })).toContain("no passage could be converted");
    expect(heldOutLine(undefined)).toBe("");
  });

  it("puts the three-condition check in one sentence of numbers", () => {
    const report = { status: "completed", seed: 20261202, passages: 3, heldSources: 1, generic: { charNgram: .612 }, conditions: { exemplars: { converted: 3, charNgram: .618, closer: { wordOverlap: 1, charNgram: 1, functionWords: 0 } }, checklist: { converted: 3, charNgram: .64, closer: { wordOverlap: 2, charNgram: 2, functionWords: 1 } }, traces: { converted: 3, charNgram: .701, closer: { wordOverlap: 3, charNgram: 3, functionWords: 2 } } } };
    expect(conditionsLine(report)).toBe("Three-condition check on 3 held-out passages, seed 20261202: generic 0.61, exemplars 0.62 (1 of 3 closer), checklist 0.64 (2 of 3 closer), traces 0.70 (3 of 3 closer).");
    expect(conditionsLine({ ...report, status: "too_few_sources" })).toContain("too few separate pieces");
    expect(conditionsLine(undefined)).toBe("");
  });
});
