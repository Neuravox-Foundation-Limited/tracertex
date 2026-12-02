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

## D12. Movement is a diagnostic. Likeness and faithfulness are the objectives

Decision (1 December 2026): the output should read like prose the writer could have written, say exactly what the source says, and be at least as readable as the source. How different it is from the source is measured and reported and earns nothing. Movement is out of the ranking total. The prompts no longer require every sentence to be rebuilt. A section the writer would not change comes back as its source, marked close to source, and that is a result. This replaces the role D5 gave movement as a gate with a floor of 0.3.

Why: a production run on the real document met the movement floor (0.343) through four cheap moves: passive inversion in most sentences, reordered list items, labelled instructions turned into descriptions, and comma lists turned into "and" chains. A human reader found the output less readable than the source and found at least six meaning changes in sections that had scored meaning 100. The prompts required a rebuild of every sentence and listed voice change as an accepted operation, the movement measure rewarded clause order and opening changes, and ranking gave movement a quarter of the total. The system was optimising what it measured, and what it measured was not the aim.

## D13. Form is gated deterministically

Decision (1 December 2026): passive share (against the source and the writer's measured habit), list order, conjunction chains, labels, imperative mood, paragraph count and length are hard gates beside the meaning gates. A contrast word the source does not use is refused, as a created cause already was.

Why: each gate closes one of the cheap moves by name. They are cheap to compute, they need no model, and a failed gate is repaired by reverting one sentence.

## D14. A model judges faithfulness, and its flags are reverted, not argued with

Decision (1 December 2026): one model call per section compares source and rewrite sentence by sentence and returns strict JSON. Each flagged sentence is put back to its source wording. A reply that cannot be parsed counts as no judgement, and the section is marked unchecked.

Why: regex markers see changed numbers, names and modals. They cannot see that "offers a route" became a statement that the thing happens, that an example list became exhaustive, or that a qualifier was dropped. Of six invented slips of the shapes the human reader found, the deterministic gates catch three and the judge caught all six in a live test. Reverting is safe in both directions: a false flag costs one sentence of style, never a meaning change.

## D15. Likeness is decided by blind comparison with the writer's examples

Decision (1 December 2026): for each section a model sees the writer's examples and two unlabelled texts in random order and says which reads more like the writer. If the source wins with confidence of 0.7 or more, the source is returned. The rhythm score stays as a secondary diagnostic.

Why: the rhythm score measures sentence length and openings only. It cannot tell whether a rewrite sounds like a person. A direct comparison asks the question the product is about, and it gives the engine a principled way to leave a passage alone.

## D16. Pasted writing is language-only evidence

Decision (1 December 2026): a user can add writing they wrote themselves without AI, state that it is their own, and tag it formal or informal. It feeds exemplars, rhythm and voice. It never touches the interaction or composition profile, and the user can delete it.

Why: the fingerprint held one excerpt per task type from 340 words of server-side text, most of it informal. A formal document needs formal examples. Pasted text has no keystrokes, so it carries no process signal and must not be counted as one. For the study this keeps the two kinds of evidence separable: finished text on one side, revision traces on the other.

## D17. The model stays Gemma 4 26B for now

Decision (1 December 2026): `@cf/google/gemma-4-26b-a4b-it` remains the default.

Why: on the real document, under one fixed faithfulness judge, its output had 0 residual flags against 11 for `@cf/qwen/qwen3.8-27b` and 8 for `@cf/openai/gpt-oss-120b`. It used about 400 neurons per run against about 2,100 and 2,000, and finished in about half the time. The free allocation is 10,000 neurons a day, which is about 24 runs on Gemma and 4 on either candidate. The rule was to switch only for a clear gain in faithfulness and likeness inside the free allocation, and neither candidate showed one.

## D18. Pasted samples are filtered to running prose

Decision (1 December 2026): before any text feeds rhythm, voice or the excerpt pool, it is reduced to running prose. Lines broken at a fixed width are rejoined. Headings, bullet and numbered list lines, table-like lines, captions, reference entries, lines with no sentence-ending mark and lines under eight words are dropped. The same filter applies to calibration text. Fingerprints stored under the older rules are refreshed in memory before use.

Why: after the owner added one formal sample, a section of the output came back in sentences of 5 to 9 words. The writer's formal evidence measured a median of 10 words per sentence with 39% short sentences. Filtered, the same evidence measures a median of 24 with 6% short. The sample had been pasted with lines broken at 60 to 100 characters, and every broken line counted as a sentence, as did every heading. The engine was matching a writer who does not exist.

## D19. Sentence architecture comes from written evidence in the draft's register, or from the draft

Decision (1 December 2026): rhythm is measured per register. A formal draft is built toward the writer's formal prose and an informal one toward their informal prose, once that register holds about 300 words of running prose. A draft of no clear register uses all the written prose together on the same condition. With too little evidence the source draft's sentence boundaries stand, the construction pass is skipped, and only expression changes. A candidate whose median sentence length falls below the writer's lower quartile for the register, or whose share of short sentences exceeds the writer's by more than 0.1, is refused.

Why: a writer's informal sentences are not evidence of how they write a briefing note. Guessing at architecture from the wrong register, or from 164 words, changes the text for no reason the writer would recognise. Leaving boundaries alone is the honest default.

## D20. One voice per document

Decision (1 December 2026): after sections are chosen, each rewritten section's median sentence length and share of short sentences are compared with the sections that came back unchanged (or with the whole source when too few did). A section more than 6 words or 0.2 away, and further away than its own source was, gets one constrained pass that only rejoins what was split. If that does not bring it into line, its source is returned. The metadata records what was done.

Why: sections are generated independently, and the style judge accepts some rewrites and rejects others. The result was one staccato section among untouched long-sentence sections. A reader should not be able to tell which sections were rewritten.

## D21. Speech shows how a person argues, never how they build sentences

Decision (1 December 2026): a transcript of the user talking is stored as spoken evidence. It is cleaned of fillers, repeats, false starts and tag questions, and its punctuation and sentence boundaries are discarded, because they are the transcriber's. One model call per change to the spoken corpus turns it into a cached thinking profile: observations on how the speaker opens a point, orders claim and reason, uses examples, signals emphasis, commits or qualifies, and which plain words and connectives they prefer, each with the number of times it was seen. No inference about personality, identity or psychology is kept. The voice pass and the style judge use the profile. Spoken text is never an exemplar and never feeds rhythm, punctuation or sentence length.

Why: most people can talk for five minutes far more easily than they can find 600 words of their own unassisted formal prose, so speech is the most available evidence of a person's own voice. What survives transcription is vocabulary and the shape of an argument. Sentence structure does not. Keeping the two apart also keeps the study clean: speech, written text and edited speech are counted and reported separately.

## D22. Order words are protected, and the judge reads connectives and pronouns

Decision (1 December 2026): "then", "next", "first", "finally", "after", "before", "afterwards" and "subsequently" may not be dropped. The faithfulness judge has two more categories: a connective that changed the logical relation, and an unclear pronoun reference.

Why: a production run turned "then address X" into "Moreover, address X" and passed every check, and split a noun phrase into a sentence beginning "They". Both read smoothly and both change what the text says.

## D23. No benchmarks against the production AI allowance

Decision (2 December 2026, the owner's standing rule):

- No benchmark and no model comparison is run against the production Cloudflare account's Workers AI allowance.
- Unit and integration tests use the stand-in model.
- If a live model call is truly needed, it is capped at 500 neurons per task. The day's usage is checked first, and the neurons used are stated in the report.
- Real-document evaluation runs happen once per release, in production, by the owner's reviewer.

Why: local benchmark runs bill the same account as production, which has a free allowance of 10,000 neurons a day. On 1 December about 12,000 of the day's 13,437 neurons went on local benchmarking for this study, and production transforms failed for about 21 hours. One evaluation run per release by the reviewer also gives the study one comparable data point per change, read by the same person, in the conditions users meet.

How it changes the record: run files in `runs/` now come from the reviewer's production run for each release. Entries in `LOG.md` report test results from the stand-in model, the reviewer's run when there is one, and the neurons used by any live call.

## D24. Model experiment: is the near copy a limit of the model or of the design?

Question (2 December 2026): with the gates, judges and prompts held fixed, does a much larger open-weights model produce output that reads more like the writer than the current model does, on the same document and the same real evidence?

Set-up: one run pair on Workers AI as an owner-approved exception to D23, with a budget of 4,500 neurons. Generation on `@cf/openai/gpt-oss-120b`, the strongest open-weights model that fits two runs in the budget on the free allocation. Both judges stay on the current model. The current model's two production runs of the same day are the comparison.

What result leads to which decision:
- The larger model changes clearly more, the changes survive the gates and judges, and a reader finds them closer to the writer: the model is the limit. Next step is a costed proposal to change the generation model.
- The larger model's output is also nearly the source, or changes more and reads no better: the design is the limit. The model stays, and the next work is on what the engine is allowed and equipped to change: the evidence in front of it and the instructions that turn evidence into edits.
- The larger model changes more and the gates or judges remove the changes: the checks are the limit, and each removed change is examined for whether the check was right.

Result: the second case. See the log entry of the same date. The model stays `@cf/google/gemma-4-26b-a4b-it`.

## D25. The model stays

Decision (2 December 2026): generation and both judges stay on `@cf/google/gemma-4-26b-a4b-it`.

Why: the experiment in D24 put a 120B open-weights model in its place for generation, with everything else fixed and the writer's real evidence. Exact sentence retention was 0.833 and 0.786, against about 0.69 for the current model. The larger model changed less, its edits were clumsier, and it cost about 3.6 times the neurons. Model size is not what limits the output.

## D26. Transfer pairs replace exemplar-only conditioning in the voice pass

Decision (2 December 2026): the voice pass is shown four to six transfer pairs in place of the block of exemplars. A pair is a short passage of the writer's prose beside a flat, generic rendering of the same content. Pairs are built once per corpus by one model call per small batch, filtered deterministically, stored per user, and chosen for each section by register and by what the section's sentences are doing (claim, evidence, recommendation, condition, list item). Speech the writer then edited gives pairs with no model call, and those are used first. Spoken pairs are never shown to a formal or neutral draft: speech contributes one line of connectives. With fewer than four usable pairs the voice pass falls back to exemplars. Every gate, both judges, the coverage check and the one-voice stage are unchanged.

Why: the engine showed the model what the writer's prose looks like and told it at length what it may not do. It never showed the task, which is to take generic prose and put it the way this writer would. An exemplar leaves the model to work out for itself what is distinctive. A pair shows the difference directly. This is the half of the approach in the low-resource authorship transfer literature (style descriptors plus few-shot transfer pairs built from the author's own text) that the engine did not have.

What goes with it:
- The thinking profile has to earn its place. An observation is kept only if it says what the speaker does where a default writer does something else, with at least three instances, and each aspect keeps one observation, so two cannot contradict each other. Profiles built under the older rules are rebuilt. A profile with nothing left is stored as empty and is not asked for again.
- A held-out check is the measure for the research question. About a fifth of the writer's passages are held back. Their generic renderings are converted using pairs built from the rest, and the result is compared with what the writer actually wrote, by word overlap and by the rhythm score. A positive gain means conditioning on the writer moved the text toward the writer. It measures pair conditioning alone, without the gates and judges.
- Three gates from reading the experiment's output: a comma splice made by joining two source sentences, a causal "as" or "since" the source does not have, and a connective dropped into the middle of a sentence.

What would change this decision: a held-out gain at or below zero on the owner's corpus once pairs are built, or a production run that reads no closer to the writer than the exemplar-only runs did.

## D27. The writer's revisions are evidence, and the engine may use them

Decision (2 December 2026): revision pairs are derived in the browser from recorded editing events and from the writer's corrections of TracerText's output, stored per user, and turned by at most one model call per saved session into counted preference statements of the form "prefers X where the text had Y". At most 20 are kept. A statement seen once is dropped unless a post-edit shows it. Typo fixes, pure additions, pure deletions and pasted text are not revisions.

Why: the research question asks whether revision traces help, and until this date no trace had ever left the browser. A finished text shows what a writer ended up with. A revision shows a choice between two ways of putting something, which is the thing style transfer has to reproduce. Corrections of the engine's own output are the most direct evidence of what it gets wrong for this writer.

## D28. A style checklist with quoted evidence replaces the thinking profile, and the second pass revises against it

Decision (2 December 2026): the thinking profile is removed from generation. Its stored data is kept. In its place is a checklist with a fixed schema (sentence openings, clause linking, qualification, connectives used and avoided, paragraph progression, word-level preferences, punctuation, habits to avoid), filled from the writer's written evidence. Every entry must quote at least two instances, and each quotation is checked against the writer's text. An entry that cannot be grounded is dropped and its field stays empty. Speech may fill connectives and word-level preferences only. The second generation pass revises against the checklist and the preference statements, scores its own result on up to five criteria from the schema, fixes the weakest, and reports the scores.

Why: the thinking profile produced generic observations, two of which contradicted each other, and no visible change. The literature the reviewer read points the same way: a profile on its own loses in every comparison, and a fixed schema with quoted evidence used to revise a sample-grounded draft beats sample-only prompting. Checking each quotation against the text is what keeps the schema from filling up with plausible inventions.

Budget: the self-score is part of the revise call, so a section still makes at most four model calls. Estimated cost is about 540 neurons for 1,000 words, against a limit of 550. This is an estimate. It has not been measured on a live model.

## D29. Examples are chosen by register and then at random

Decision (2 December 2026): exemplars and transfer pairs are chosen by the draft's register and then drawn at random with a seed fixed for the request. They are no longer chosen for what a passage is about or for the job its sentences do. This replaces the selection by sentence function in D26. The revise pass shows exemplars by default.

Why: selecting examples by content similarity is reported to lower authorship accuracy sharply, because the model copies content where it should copy style. A seeded draw also makes a run repeatable and lets the three conditions of the test see the same examples.

## D30. One controlled test for the research question

Decision (2 December 2026): the research question is tested by three conditions that differ only in what the revise pass is given (exemplars, plus checklist, plus revision traces), on passages from sources held back whole, with a named seed and three measures of closeness to what the writer wrote. The protocol is in README.md and was written before any result. The criterion for what counts as support is the owner's to state and is recorded there before the first run.

Why: five conditioning methods were tried one after another, each judged by reading one output. That cannot separate the effect of a method from the effect of everything else that changed with it. Holding whole sessions back stops a passage's own session from informing its conversion.

## D31. The condition and seed parameters are open to any signed-in user, for now

Decision (2 December 2026, the owner's): `condition` and `seed` on `/api/transform` and the seed of the three-condition check are accepted from any signed-in user. They must be restricted to the owner before any second user is admitted.

Why: the application has one user, behind Cloudflare Access, and no owner flag exists in the schema. Adding one now would serve neither the product nor the research question. With a second user the parameters would let that user run an experiment on their own documents without knowing it mattered, and would spend the shared model allowance.

## D32. The criterion for the controlled test is fixed before any result

Decision (2 December 2026, the owner's): support for the research question means that traces beats checklist on held-out closeness in a majority of held-out passages, on at least two of the three measures, across two seeds. Anything else is a negative result, a tie included. The secondary comparison, checklist against exemplars, is judged by the same rule. The seeds are 20261202 and 20261203. Measures, thresholds and seeds do not change after a result has been seen, and any later change is recorded as a dated deviation.

Reading of "across two seeds" applied in code: the comparison must be won under each seed separately. Results are not pooled across seeds. This is the stricter reading. All three conditions show the same exemplars. Transfer pairs stay selectable, are off by default and are not part of this test.

Why: a rule chosen after the numbers are in can always be made to fit them. Passage-level wins on two of three measures keep one topic-heavy passage or one measure from deciding the outcome. Two seeds keep one lucky split from deciding it.
