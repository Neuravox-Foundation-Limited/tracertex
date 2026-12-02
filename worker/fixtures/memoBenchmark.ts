/**
 * A synthetic memo that reproduces the STRUCTURE of real pasted briefing
 * notes: memo header lines, numbered headings, imperative sentences that open
 * with capitalised verbs, labelled list paragraphs, a first-person
 * recommendation, and a "Selected references" list with author strings and
 * years. Every organisation, person, programme and figure is invented.
 *
 * Real documents arrive either with blank lines between paragraphs or with a
 * single line break. Both forms are exported and must behave identically.
 */

export const MEMO_HEADER = `Advice Memo: Proposal for a Six Month Leak Detection Pilot
To: Programme Director, WRF Coastal
From: Technical Adviser
Date: 4 March 2027
Subject: Preferred pilot for the final funding window`;

export const MEMO_REFERENCES = `Selected references

Tavira Water Authority. (2026). Annual Network Performance Report. TWA network report

Coastal Resilience Fund. Guidance for final window proposals. WRF guidance page

Okonjo, P. R., Lindqvist, A. B., Marsh, T. D., & Varga, E. (2025). Acoustic Methods for Locating Leaks in Buried Mains. Journal of Urban Water Systems, 12(3), 45–61. Acoustic methods study

Northmere Institute of Hydraulics. (2026). LeakSense: Field Trials in Two Coastal Districts. NMI LeakSense case study

Harbour Cities Network. (2024). Clean Networks and Resilient Supply Partnership: Founding Statement. Partnership founding statement`;

const BODY = `1. Options on the table

Only two options were looked at closely.

Listening for leaks on the mains already in the ground is the quicker of the two. TWA logs pressure across the northern districts every night, and NMI has tried cheap acoustic sensors on buried pipes of a similar age and material. The size of the problem is plain: a 2026 TWA review found that 31% of treated water never reached a meter, and it named slow leak location as the main reason.

Smart meters in homes are the other option worth weighing. A Harbour Cities Network project brought a Taviran supplier together with Dutch and Portuguese firms to settle meter data standards. Those ties have lasted, and they helped the supplier win a US$2 million order for a regional metering programme.

I recommend the acoustic option. Household metering already has a working supply route across the border, so WRF would add little there. For leak location the sensors exist and the utility is willing, but nobody has yet shown that repair crews will use the readings day after day.

2. How this serves WRF

WRF has six months left and should not use them to survey a new sector. Earlier grants paid for network mapping and built links among utilities, universities and regulators, and the Delta programme worked on demand-led routes into operations. Tavira and its Dutch counterparts have also worked together before, under the Clean Networks and Resilient Supply Partnership.

So the useful test is a small one: will a sensor design that already exists get past a single operational obstacle once an outside partner brings the skill the utility lacks?

Each side gets something. Taviran engineers receive help with equipment they already own. Dutch researchers may learn how their methods cope with unfamiliar soil, pressure and maintenance regimes. The pilot sits alongside the Open Data workstream and is separate from Trusted AI. Machine learning or AI belongs in the pilot only where it removes the chosen obstacle.

3. Who does what

In Tavira, the Ministry of Infrastructure and Coastal Planning should set the policy frame, and the Regional Water Regulator advises on tariffs. Neither body should sit on the critical path.

TWA would own the assets throughout. Installation at scale needs a local contractor, and a district operations manager must say what counts as an acceptable result.

From the Netherlands, the Northmere Institute of Hydraulics would supply sensor calibration and validation. Their LeakSense work deals with exactly this step, from field prototype to routine deployment.

4. Pilot: District Metering Rapid Trial

Weeks 1-2: Screen the short list of candidate districts. A district goes forward only when it has a named operations lead, reliable pressure records, a location problem that can be solved, and a contractor able to install sensors.

Weeks 3-8: Agree targets for loss, cost and upkeep; settle data and IP terms; then work on the location problem with the NMI team.

Weeks 9-12: Test the adjusted sensors alongside the repair crews and compare results with the starting figures.

Weeks 13-14: Complete the operating cost model and choose between continuing, procuring and seeking further funding.

Nobody expects a polished system from fourteen weeks. The pilot should show whether an existing sensor design can get noticeably nearer to everyday use when two partners concentrate on it.

5. What could go wrong

Equipment chosen before the need is clear: Do not pick a district until its operations lead has described the difficulty and accepted the loss and cost targets.

Too much specification: Make unit cost, ease of fitting and locally stocked parts fixed limits from the first day.

Slow data or contract agreements: Agree ownership, licensing and publication rules before any field work, limit the number of partners, and rely on contract routes that are already open.

6. What early progress looks like

By week 10, the chosen sensors reach the location accuracy target set at the outset.

By week 14, a contractor holds a costed installation plan inside the budget ceiling, and the operations lead reports that the crews can use the equipment as intended.`;

/** Blank lines between paragraphs. */
export const MEMO_BLANK_LINES = `${MEMO_HEADER}\n\n${BODY}\n\n${MEMO_REFERENCES}`;
/** The same document as it arrives from many editors: one line break between paragraphs, none blank. */
export const MEMO_SINGLE_BREAKS = MEMO_BLANK_LINES.replace(/\n\n/g, "\n");

/**
 * A stand-in for a careful rewrite of the memo: one sentence in each section
 * has a phrase moved, and nothing is added, dropped, reordered or put into the
 * passive. Tests use it where they need a change that every gate accepts.
 */
const MEMO_RECASTS: Array<[string, string]> = [
  ["TWA logs pressure across the northern districts every night, and NMI", "Every night TWA logs pressure across the northern districts, and NMI"],
  ["WRF has six months left and should not use them to survey a new sector.", "With six months left, WRF should not use them to survey a new sector."],
  ["TWA would own the assets throughout.", "Throughout, TWA would own the assets."],
  ["The pilot should show whether an existing sensor design can get noticeably nearer to everyday use when two partners concentrate on it.", "When two partners concentrate on it, the pilot should show whether an existing sensor design can get noticeably nearer to everyday use."],
  ["Too much specification: Make unit cost, ease of fitting and locally stocked parts fixed limits from the first day.", "Too much specification: From the first day, make unit cost, ease of fitting and locally stocked parts fixed limits."],
  ["By week 10, the chosen sensors reach the location accuracy target set at the outset.", "The chosen sensors reach the location accuracy target set at the outset by week 10."],
];
export const recastMemo = (passage: string): string => MEMO_RECASTS.reduce((text, [from, to]) => text.replace(from, to), passage);
