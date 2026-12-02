import { describe, expect, it } from "vitest";
import { PROTOCOL_SEEDS, protocolVerdict, wonRun, type HeadToHead, type ProtocolRun } from "./protocol";
import { verdictLine } from "./stylePairsText";

const result = (passages: number, wordOverlap: number, charNgram: number, functionWords: number): HeadToHead => ({ passages, wins: { wordOverlap, charNgram, functionWords } });
const run = (seed: number, traces: HeadToHead | undefined, checklist: HeadToHead | undefined = result(4, 0, 0, 0), status = "completed"): ProtocolRun => ({ status, seed, comparisons: { ...(traces ? { tracesOverChecklist: traces } : {}), ...(checklist ? { checklistOverExemplars: checklist } : {}) } });
const [first, second] = PROTOCOL_SEEDS;

describe("the protocol's decision rule", () => {
  it("fixes two seeds", () => { expect(PROTOCOL_SEEDS).toEqual([20261202, 20261203]); });

  it("counts a run as won only with a majority of passages on at least two of the three measures", () => {
    expect(wonRun(result(4, 3, 3, 0))).toBe(true);
    expect(wonRun(result(4, 3, 2, 2))).toBe(false);
    expect(wonRun(result(4, 4, 0, 0))).toBe(false);
    expect(wonRun(result(5, 3, 3, 1))).toBe(true);
    expect(wonRun(result(0, 0, 0, 0))).toBe(false);
    expect(wonRun(undefined)).toBe(false);
  });

  it("treats exactly half the passages as a tie, and a tie as a negative result", () => {
    expect(wonRun(result(4, 2, 2, 2))).toBe(false);
    expect(protocolVerdict([run(first, result(4, 2, 2, 2)), run(second, result(4, 2, 2, 2))], "tracesOverChecklist")).toBe("negative");
  });

  it("needs both seeds for support", () => {
    expect(protocolVerdict([run(first, result(4, 3, 3, 1)), run(second, result(4, 4, 3, 3))], "tracesOverChecklist")).toBe("support");
    expect(protocolVerdict([run(first, result(4, 3, 3, 1)), run(second, result(4, 1, 3, 2))], "tracesOverChecklist")).toBe("negative");
  });

  it("stays undecided when a seed is missing, failed or run under another seed", () => {
    expect(protocolVerdict([run(first, result(4, 4, 4, 4))], "tracesOverChecklist")).toBe("incomplete");
    expect(protocolVerdict([run(first, result(4, 4, 4, 4)), run(second, result(4, 4, 4, 4), undefined, "no_conversions")], "tracesOverChecklist")).toBe("incomplete");
    expect(protocolVerdict([run(first, result(4, 4, 4, 4)), run(31, result(4, 4, 4, 4))], "tracesOverChecklist")).toBe("incomplete");
    expect(protocolVerdict([run(first, undefined), run(second, result(4, 4, 4, 4))], "tracesOverChecklist")).toBe("incomplete");
  });

  it("judges the secondary comparison by the same rule, separately", () => {
    const runs = [run(first, result(4, 0, 0, 0), result(4, 3, 3, 3)), run(second, result(4, 0, 0, 0), result(4, 3, 4, 0))];
    expect(protocolVerdict(runs, "checklistOverExemplars")).toBe("support");
    expect(protocolVerdict(runs, "tracesOverChecklist")).toBe("negative");
  });

  it("puts the counts and both verdicts in one line", () => {
    const base = { passages: 4, heldSources: 1, generic: { charNgram: .5 }, conditions: {} };
    const line = verdictLine([{ ...base, ...run(first, result(4, 3, 3, 1)) }, { ...base, ...run(second, result(4, 4, 3, 3)) }]);
    expect(line).toContain("seed 20261202: traces closer than checklist on 3, 3 and 1 of 4 passages");
    expect(line).toContain("Traces over checklist: supported.");
    expect(line).toContain("Checklist over exemplars: not supported.");
    expect(verdictLine([])).toBe("");
  });
});
