/**
 * Invented writing by an invented writer, used as style evidence in tests.
 * None of it is genuine calibration writing or a real user's text.
 */

/** About 340 words of formal running prose in medium to long sentences. */
export const FORMAL_PROSE = `A town library is judged too often by the number of books it lends, when the better measure is how many people leave knowing something they did not know when they arrived. The lending figures are easy to collect, which is why they dominate every annual report, but they say nothing about the reader who spent an afternoon with a reference work and borrowed nothing at all.

When the council reviewed its branches last spring, it compared loans per head across the district and concluded that the two smallest branches were failing. That conclusion does not survive a visit. Both branches sit beside primary schools, and on most afternoons they are full of children doing homework at tables the schools themselves cannot provide, with a librarian who knows which of them needs help and which only needs quiet.

A fairer assessment would begin with what each branch is for, because a branch that serves commuters has different work to do from one that serves a school or a care home. It would then ask the people who use the building what they came for and whether they found it, and it would treat the answers as evidence of the same standing as the loan count. None of this is expensive, although it does require someone to stand in the room and ask.

The objection is that such evidence is soft, and that a council needs numbers it can defend when budgets are cut. There is something in that, since a figure can be audited and an impression cannot. Yet a number that measures the wrong thing protects nobody, and it has already led the council to the edge of closing the two branches that do the most for the families with the least room at home.

The review should therefore be repeated with a wider set of measures before any closure is decided, and the librarians themselves should help to choose them, because they are the only people who see the whole of what happens in the building from one week to the next.`;

/**
 * The same kind of prose as it arrives when pasted from a report: a title,
 * section headings, a bullet list, a numbered list, a table row, a caption, a
 * reference entry, and paragraphs broken at a fixed width with no blank lines
 * between a heading and its text.
 */
export const PASTED_REPORT = `Branch Libraries Review
Summary of findings
A town library is judged too often by the number of books it lends, when the
better measure is how many people leave knowing something they did not know
when they arrived. The lending figures are easy to collect, which is why they
dominate every annual report, but they say nothing about the reader who spent
an afternoon with a reference work and borrowed nothing at all.
Key points
- Loans per head
- Visits per week
- Homework places
1. Count visits
2. Ask readers
3. Publish results
Branch    Loans    Visits
North     1,204    3,310
Figure 2: Visits by branch, spring term
What the review missed
When the council reviewed its branches last spring, it compared loans per head
across the district and concluded that the two smallest branches were failing.
That conclusion does not survive a visit. Both branches sit beside primary
schools, and on most afternoons they are full of children doing homework at
tables the schools themselves cannot provide.
Next steps
The review should therefore be repeated with a wider set of measures before any
closure is decided, and the librarians themselves should help to choose them,
because they are the only people who see the whole of what happens in the
building from one week to the next.
Harlow, J. M., & Pettifer, D. (2024). Measuring what libraries do. Journal of Public Reading, 8(2), 14–29.`;

/** A formal written sample for a test fingerprint. */
export const FORMAL_SAMPLE = { id: "formal-sample", register: "formal" as const, kind: "written" as const, text: FORMAL_PROSE, createdAt: "2026-02-01" };
