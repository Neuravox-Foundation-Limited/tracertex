import { describe, expect, it } from "vitest";
import { isPassiveSentence, measureVoice, passiveConstructions } from "../src/profile/voice";
import { assessForm, paragraphsChanged, chainedSeries, compareVoice, imperativeVerb, isLabelledItem, labelOf, lengthDrift, lostImperatives, lostLabels, reorderedSeries, seriesAnchors } from "./styleForm";
import { assessSafety, markerChanges } from "./styleGuards";
import { splitDraftIntoSections } from "./styleSections";

describe("voice", () => {
  it("recognises passive constructions with regular and irregular participles", () => {
    for (const sentence of ["The report was written by the committee.", "Three sites were selected in April.", "The costs are not yet known.", "The bridge has been rebuilt twice.", "The samples get tested every week."]) expect(isPassiveSentence(sentence), sentence).toBe(true);
    for (const sentence of ["The committee wrote the report.", "The board is indeed ready.", "Costs are rising.", "We need more speed.", "The team has agreed terms."]) expect(isPassiveSentence(sentence), sentence).toBe(false);
    expect(passiveConstructions("It was built in 1990 and was then sold.")).toHaveLength(2);
    expect(measureVoice(["The committee wrote the report. It was approved in May. The board met twice. Nobody objected."])).toMatchObject({ sentenceCount: 4, passiveSentences: 1, passiveShare: .25 });
  });

  const source = "The committee reviewed the plan in May. The board approved the budget. Staff trained the volunteers over two weekends. The auditors checked every invoice.";
  const flipped = "The plan was reviewed by the committee in May. The budget was approved by the board. The volunteers were trained by staff over two weekends. The auditors checked every invoice.";

  it("refuses a candidate that uses the passive more than both the source and the writer", () => {
    expect(compareVoice(source, flipped, .1)).toMatchObject({ sourceShare: 0, outputShare: .75, excessive: true });
    expect(assessSafety(source, flipped, { writerPassiveShare: .1 }).valid).toBe(false);
    expect(assessSafety(source, flipped, { writerPassiveShare: .1 }).warnings.join(" ")).toContain("uses the passive in 3 sentences where the source uses it in 0");
    expect(assessForm(source, flipped, { writerPassiveShare: .1 }).corrections.join(" ")).toContain("Put them back in the active voice");
  });

  it("allows passives the writer habitually uses, and passives the source already had", () => {
    expect(compareVoice(source, flipped, .8).excessive).toBe(false);
    expect(compareVoice(flipped, flipped, 0).excessive).toBe(false);
    const one = "The committee reviewed the plan in May. The budget was approved by the board. Staff trained the volunteers over two weekends. The auditors checked every invoice.";
    // One extra passive in four sentences is 25%, above a writer at 10% plus the margin.
    expect(compareVoice(source, one, .1).excessive).toBe(true);
    expect(compareVoice(source, one, .2).excessive).toBe(false);
    // Turning a passive active is never refused.
    expect(compareVoice(flipped, source, 0).excessive).toBe(false);
  });
});

describe("lists and series", () => {
  const source = "The grant covers tooling, certification, field trials and staff training.";

  it("finds the items of a series and leaves ordinary comma clauses alone", () => {
    expect(seriesAnchors(source)).toEqual([["tooling", "certification", "trials", "staff"]]);
    expect(seriesAnchors("The grant covers tooling, certification, and field trials.")).toEqual([["tooling", "certification", "field"]]);
    expect(seriesAnchors("Links among utilities, universities and regulators were built.")).toEqual([["utilities", "universities", "regulators"]]);
    expect(seriesAnchors("When the survey closes, the council will publish the results and the minutes.")).toEqual([]);
    expect(seriesAnchors("The board met in March, and the plan was approved.")).toEqual([]);
  });

  it("protects the order of the items", () => {
    expect(reorderedSeries(source, "The grant covers certification, tooling, field trials and staff training.")).toHaveLength(1);
    expect(reorderedSeries(source, "The grant covers staff training, field trials, certification and tooling.")).toHaveLength(1);
    expect(reorderedSeries(source, "Tooling, certification, field trials and staff training are covered by the grant.")).toEqual([]);
    expect(assessSafety(source, "The grant covers certification, tooling, field trials and staff training.")).toMatchObject({ valid: false, formViolations: 1 });
  });

  it("refuses a comma list rewritten as a chain of conjunctions", () => {
    expect(chainedSeries(source, "The grant covers tooling and certification and field trials and staff training.")).toHaveLength(1);
    expect(chainedSeries("Links among utilities, universities and regulators were built.", "Links among utilities and universities and regulators were built.")).toHaveLength(1);
    expect(chainedSeries(source, source)).toEqual([]);
    expect(assessSafety(source, "The grant covers tooling and certification and field trials and staff training.").valid).toBe(false);
    // A chain the source itself used is the writer's own choice.
    const chain = "They tested and failed and tested and failed and tested again.";
    expect(chainedSeries(chain, chain)).toEqual([]);
  });
});

describe("labelled items", () => {
  const source = "Weeks 1-2: Screen the short list of districts.\n\nWeeks 3-8: Agree targets for loss, cost and upkeep.\n\nOver-specification: Make unit cost a fixed limit from the first day.";

  it("recognises a short label followed by text, and not a sentence that happens to contain a colon", () => {
    expect(labelOf("Weeks 1-2: Screen the short list.")).toBe("Weeks 1-2");
    expect(labelOf("Slow data or contract agreements: Agree ownership first.")).toBe("Slow data or contract agreements");
    expect(isLabelledItem("The useful test is a small one: will the design get past the obstacle?")).toBe(false);
    expect(isLabelledItem("The board met in March.")).toBe(false);
    expect(isLabelledItem("See https://example.org for the full table.")).toBe(false);
  });

  it("keeps each label, its colon and the order of the items", () => {
    expect(lostLabels(source, source)).toEqual([]);
    expect(lostLabels(source, source.replace("Weeks 1-2: Screen the short list of districts.", "In weeks 1-2 the short list of districts is screened."))).toEqual(["Weeks 1-2"]);
    expect(lostLabels(source, source.replace("Over-specification: Make", "Over-specification is avoided if you make"))).toEqual(["Over-specification"]);
    expect(lostLabels(source, "Weeks 3-8: Agree targets for loss, cost and upkeep.\n\nWeeks 1-2: Screen the short list of districts.\n\nOver-specification: Make unit cost a fixed limit from the first day.")).toEqual(["the order of the labelled items"]);
    expect(assessSafety(source, source.replace("Weeks 1-2: Screen", "During weeks 1-2, screen")).valid).toBe(false);
  });

  it("keeps a block of consecutive labelled items in one section so they are styled together", () => {
    const item = (label: string) => `${label}: ${"Agree the terms with every partner before any field work begins. ".repeat(6).trim()}`;
    const intro = "The pilot runs in four stages and each stage ends with a decision. ".repeat(3).trim();
    const sections = splitDraftIntoSections(`4. Pilot\n\n${intro}\n\n${["Weeks 1-2", "Weeks 3-8", "Weeks 9-12", "Weeks 13-14"].map(item).join("\n\n")}`, 200);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.body.match(/^Weeks [\d-]+:/gm)).toHaveLength(4);
  });
});

describe("mood", () => {
  it("recognises an instruction and its verb, with or without a label", () => {
    expect(imperativeVerb("Agree ownership before field work begins.")).toBe("agree");
    expect(imperativeVerb("Weeks 9-12: Test the adjusted sensors alongside the crews.")).toBe("test");
    expect(imperativeVerb("Do not pick a district until its lead has described the difficulty.")).toBe("pick");
    expect(imperativeVerb("Please send the figures by Friday.")).toBe("send");
    expect(imperativeVerb("Test results show a steady fall.")).toBeUndefined();
    expect(imperativeVerb("The team will agree ownership first.")).toBeUndefined();
    expect(imperativeVerb("Plans are reviewed each quarter.")).toBeUndefined();
  });

  it("keeps an instruction an instruction", () => {
    const source = "Risk of delay: Agree ownership and licensing before any field work, and limit the number of partners.";
    expect(lostImperatives(source, source)).toEqual([]);
    expect(lostImperatives(source, "Risk of delay: Before any field work, agree ownership and licensing, and limit the number of partners.")).toEqual([]);
    expect(lostImperatives(source, "Risk of delay: Ownership and licensing are agreed before any field work, and the number of partners is limited.")).toEqual(["agree"]);
    expect(lostImperatives("Do not pick a district yet.", "A district is not picked yet.")).toEqual(["pick"]);
    expect(assessSafety(source, "Risk of delay: Ownership and licensing are agreed before any field work, and the number of partners is limited.").valid).toBe(false);
  });
});

describe("length", () => {
  const source = Array.from({ length: 10 }, (_, index) => `Sentence number ${index + 1} has exactly eight words here.`).join(" ");

  it("holds a section to about a tenth of its source length, in both directions", () => {
    const words = source.split(" ");
    expect(words).toHaveLength(80);
    expect(lengthDrift(source, source)).toBe(0);
    expect(lengthDrift(source, `${source} Six more words are added here.`)).toBe(0);
    expect(lengthDrift(source, `${source} This extra sentence pads the passage with eleven more words in total.`)).toBe(12);
    expect(lengthDrift(source, words.slice(0, 66).join(" "))).toBe(-14);
    // A very short passage gets a few words of slack.
    expect(lengthDrift("The board met in March.", "In March, the board met again.")).toBe(0);
  });

  it("makes a padded rewrite invalid", () => {
    const padded = `${source} This extra sentence pads the passage with eleven more words in total.`;
    expect(assessForm(source, padded).warnings.join(" ")).toContain("12 words longer");
    expect(assessSafety(source, padded).valid).toBe(false);
  });
});

describe("paragraphs", () => {
  it("refuses merged or split paragraphs in a passage that has several", () => {
    const source = "By week 10, the sensors reach the accuracy target.\n\nBy week 14, a contractor holds a costed plan.";
    expect(paragraphsChanged(source, source)).toBe(false);
    expect(paragraphsChanged(source, source.replace("\n\n", " "))).toBe(true);
    expect(assessSafety(source, source.replace("\n\n", " ")).valid).toBe(false);
    expect(paragraphsChanged("One paragraph only.", "One paragraph only.")).toBe(false);
  });
});

describe("contrast", () => {
  it("refuses a contrast the source does not state", () => {
    const source = "The northern depot handles grain. The southern depot handles fuel.";
    expect(markerChanges(source, "The northern depot handles grain. However, the southern depot handles fuel.").join(" ")).toContain("A contrast was created");
    expect(markerChanges(source, "The northern depot handles grain, and the southern depot handles fuel.")).toEqual([]);
    expect(markerChanges("The plan is sound, but it is late.", "The plan is sound. However, it is late.")).toEqual([]);
  });
});
