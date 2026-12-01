# Design decisions

Short records of what was decided and why. New decisions are added at the end. A decision that is later reversed stays in place, with a note pointing to the one that replaced it.

## D1. Exemplars over statistics

Decision: the model is shown short excerpts of the writer's own text, with measured rhythm as supporting direction.

Why: prompting with statistics alone (mean sentence length, punctuation rates) produced output nearly identical to the source. The model could read the numbers and still had no picture of the writing. Excerpts gave it one, and rewriting became substantial as soon as they were introduced (commit 64ff380).

## D2. Register is set by the source

Decision: the register of the draft (formal, neutral, conversational) is detected for the whole document and is a condition the output must satisfy. Exemplars supply sentence habits and never register.

Why: with exemplars alone, conversational habits and first person from calibration writing leaked into a formal document, and certainty changed (9bfe85d).

## D3. Section-level generation

Decision: drafts are split at headings into sections of at most 250 words, and each section is generated and validated on its own.

Why: a long draft sent whole came back as a near copy. Short units leave the model room to restructure, and a failure in one unit costs only that unit.

## D4. Structure before vocabulary

Decision: the first pass changes sentence architecture only (boundaries, clause order, openings). Voice and word choice come second.

Why: asked for a full rewrite, the model swapped synonyms inside unchanged sentence frames. A writer's style lives more in how sentences are built than in which words fill them, and structural change is also what the movement measure rewards.

## D5. Movement as a separate gate

Decision: how far the text moved from the source is measured on its own axis, separate from safety (did meaning survive) and style similarity (did it move toward the writer). It has its own floor, and its ranking credit is capped.

Why: when safety was the only gate, the safest candidate was always the source itself, and the pipeline collapsed to near copies (9bfe85d, fd2d28d). Capping the credit stops ranking from preferring a rewrite merely for changing more.

## D6. Deterministic safety gates, with sentence-level repair

Decision: meaning is protected by deterministic checks on facts, names, stance, negation, limits and causal links. A candidate that fails is repaired by reverting only the offending sentences.

Why: the model makes roughly one local meaning slip per 150 words. Rejecting a whole section for one slip forced near copies. Asking the model again tends to return the same slip. Reverting one sentence keeps the rest of the work at no model cost.

## D7. Protected terms are extracted one line at a time

Decision (1 December 2026): a protected name never spans a line break, and a capitalised word that only opens a sentence, a line or a clause after a colon is not a name.

Why: extraction over the whole document produced terms that existed only at document level, such as a heading joined to the first word of the next paragraph. Every section passed its own check and the document then failed. Line-local extraction makes the terms of a document exactly the terms of its sections.

## D8. Partial results over all or nothing

Decision (1 December 2026): a section with no safe rewrite keeps its source. If the reassembled document fails validation, only the responsible sections are reverted. A document below the movement floor is returned with a flag. The writer is told which of these happened.

Why: the first real document returned nothing after 81 seconds. A partial result that is honest about its gaps is useful, and the per-section outcomes are also the data this study needs.

## D9. Benchmarks must have the structure of real pasted documents

Decision (1 December 2026): synthetic fixtures reproduce the structure of real documents (memo headers, single line breaks, labelled lists, reference lists without a "References" heading). The owner's real benchmark is run locally and never committed.

Why: the earlier benchmark was written by the engineer who wrote the engine. It had blank lines between paragraphs and a heading that said "References", and it hid six defects that the first real document triggered.

## D10. The research question was narrowed to revision traces

Decision (1 December 2026): the original question was "Does incorporating writing-process signals alongside textual exemplars improve low-resource authorship style transfer compared with textual exemplars alone?" It is now "Do a writer's own revision traces improve personal style transfer over finished exemplars alone, when only a few hundred words of their writing are available, and does the learned style hold across registers?" with the secondary question "How much genuine writing is needed before gains flatten?"

Why: typing-process signals include timing (pauses, bursts, inter-key intervals). Timing describes motor behaviour and is unlikely to inform finished prose. Revision traces record what the writer changed and what they changed it to, which is direct evidence of stylistic preference.

## D11. No detector-driven logic

Decision: no AI-detector integration and no logic tuned to detector output. No synthetic keystroke or revision-history generation.

Why: the aim is fidelity to the writer's own style and to the source's meaning. Both are measured directly.
