# TracerText research record

TracerText is a live product and also a study of low-resource personal authorship style transfer. This folder is the record that a later publication will draw on. It holds numbers and descriptions only. The repository is public, so no user drafts, calibration text, exemplars, outputs or email addresses are stored here.

## Research questions

Working question: do a writer's own revision traces improve personal style transfer over finished exemplars alone, when only a few hundred words of their writing are available, and does the learned style hold across registers?

Secondary question: how much genuine writing is needed before gains flatten?

The question was narrowed on 1 December 2026. The reasoning is in [DECISIONS.md](DECISIONS.md).

## What the literature says

Read by the reviewer and recorded on 2 December 2026. These set what to expect and what to avoid.

- Wang et al., EMNLP Findings 2025: few-shot imitation of everyday authors remains weak across six models. More demonstrations (2 to 10) barely help. Selecting examples by content similarity sharply lowers authorship accuracy.
- SP-REFINE (arXiv 2611.27211): a fixed style schema with quoted evidence and habits to avoid, used to revise a sample-grounded draft with self-scoring, beats sample-only prompting. A profile alone loses in every comparison.
- Gao et al., NeurIPS 2024 (PRELUDE and CIPHER): preferences inferred from a user's edits and retrieved by context reduce later edit cost.
- A 2026 post-editing study (arXiv 2604.24444): people's own edits move text toward their writing and make it feel theirs.
- Patel et al. (STYLL) and later comparisons: prompting methods move text only a small distance toward the author. Expect modest gains.

Where this project stood on that date: faithfulness works (no fact failures, the coverage gate holds, length within 1%). Voice does not. Five conditioning methods (statistics, exemplars, a formal sample, a spoken thinking profile, transfer pairs) each produced a near copy or a worse text, and a 120B model did no better. Revision traces, which the research question is about, had never reached the engine.

## Protocol for the controlled test

Written on 2 December 2026, before any result from this test exists. The criterion at the end was stated by the owner the same day, also before any result.

Conditions. Each is a value of the `condition` parameter of `/api/transform` and of the three-condition check. They differ only in what the revise pass is given.
- `exemplars`: the writer's exemplars and measured rhythm. The baseline.
- `checklist`: the same exemplars, plus the style checklist built from the writer's written evidence.
- `traces`: the checklist, plus preference statements inferred from the writer's revision pairs.

Held constant across conditions: the model, the prompts apart from the added blocks, the gates and judges, and the examples. Examples are chosen by register and then at random, with one seed for the request, so all three conditions see the same examples.

The check (`POST /api/evaluation/conditions`, or "Run three-condition check" on the Profile page).
- About 20% of the writer's sources (sessions and written samples) are held back whole, chosen by seed. At least one is held back and at least one is kept.
- The checklist and the preference statements are rebuilt from the remaining sources only, so nothing from a held-out source reaches its own conversion.
- The generic rendering of each held-out passage is converted once under each condition, in a single call without the gates and judges.
- Seeds: 20261202 and 20261203, fixed on 2 December 2026. The same seed holds back the same sources. "Run three-condition check" runs both, one after the other.

Measures. Each compares a text with the passage the writer actually wrote, from 0 to 1.
- Word overlap: the F1 of the two texts' word multisets.
- Character n-gram overlap: the F1 of their character 4-grams. Less tied to topic words.
- Function-word similarity: the cosine of their function-word rates. Carries style and almost no topic.

Reported for each condition: the mean of each measure over the held-out passages, the number of passages that moved closer than their generic rendering on each measure, and the number of passages. The generic rendering's own closeness is reported as the floor.

Reported for each comparison: on how many held-out passages the first condition came closer to the writer's own text than the second, by each measure, over the passages both conditions converted.

What counts as support for the research question, in the owner's words (2 December 2026): "traces beats checklist on held-out closeness in a majority of held-out passages, on at least two of the three measures, across two seeds".

What counts as a negative result, in the owner's words: "anything else, including a tie".

Secondary comparison: checklist against exemplars, by the same rule.

How the rule is applied (`src/profile/protocol.ts`):
- A passage is won when the first condition's closeness is higher than the second's on that measure. Equal closeness is a tie and is not a win.
- A majority is more than half of the passages both conditions converted. Exactly half is not a majority.
- A run is won when at least two of the three measures each show a majority.
- Support needs the run won under both seeds. One seed won and one lost is a negative result.
- A seed that did not run, or did not complete, leaves the outcome undecided. It is run again under the same seed. It is not read as support or as a negative result.

Measures, thresholds and seeds are not changed after a result has been seen. Any later change is recorded in LOG.md as a dated deviation, with the reason.

## The system in one page

A writer completes four short calibration tasks in the app's editor (personal, explanation, argument, revision). The editor records every insertion, deletion, replacement, cursor move and pause locally in the browser. From these sessions the app builds two things.

- A Writer Profile: aggregate measurements of interaction, language and composition, including sentence and paragraph revision rates.
- A StyleFingerprint: sentence rhythm statistics measured on the finished calibration text, plus a small set of representative excerpts used as exemplars.

The profile and fingerprint are stored in Cloudflare D1. Raw keystroke events stay in the browser. At present the engine conditions on finished text (rhythm and exemplars) and on two coarse composition rates from the profile. Revision traces themselves do not yet reach the engine. Closing that gap is what the working question tests.

To rewrite a draft, the Worker runs this pipeline.

1. Sectioning (`worker/styleSections.ts`). The draft is split at headings into sections of at most 250 words. Memo header lines and everything from a reference heading onwards are preserved verbatim and never sent to the model. Blank-line and single-line-break documents give the same sections. A block of consecutive labelled items stays in one section.
2. Evidence (`src/profile/prose.ts`, `src/profile/styleFingerprint.ts`, `worker/thinkingProfile.ts`). All text is first reduced to running prose: wrapped lines are rejoined and headings, list lines, tables, captions and references are dropped. Rhythm is measured per register. A spoken transcript is cleaned and turned into a cached thinking profile of how the speaker makes a point. It never feeds rhythm and is never shown as an example of sentence construction. Up to about 600 words of the writer's own text are placed in front of the model for each request, chosen from every style-eligible calibration session and every pasted writing sample. Register match with the draft comes first and variety second. Pasted samples are language-only evidence.
3. Transfer pairs (`worker/transferPairs.ts`). Short passages of the writer's prose, each beside a generic rendering written by the model, filtered deterministically and stored per user. The voice pass is shown five of them, chosen by register and by what the section's sentences are doing, in place of exemplars.
3a. Generation per section (`worker/styleTransformer.ts`, `worker/stylePrompts.ts`). Pass 1 changes how sentences are built, and only where the writer's examples show a different way of building them. Pass 2 audits pass 1 by measurement and adjusts voice. A sentence that already fits the writer stays. The model is `@cf/google/gemma-4-26b-a4b-it` on Workers AI.
4. Safety gates (`worker/styleGuards.ts`). Every candidate is checked deterministically against its source: numbers, dates, currency, citations, URLs, names and acronyms, stance and modality, negation, limits and conditions, causal and contrast links, first person and content coverage.
5. Form gates (`worker/styleForm.ts`). Passive share against the source and the writer, the order of list items, comma lists turned into conjunction chains, labels and their colons, imperative mood, paragraph count, and length within about a tenth of the source. A candidate that fails a safety or form gate is repaired by reverting only its offending sentences (`worker/styleRepair.ts`).
6. Ranking. Candidates that pass the gates are ranked on style similarity, meaning and fluency. Movement is not part of the total.
7. Faithfulness judge (`worker/styleJudges.ts`). One model call reads the source and the chosen candidate as numbered sentences and returns the output sentences that say something the source does not. Flagged sentences are reverted to their source wording and the result is checked again by the gates. If the call fails, the section is marked unchecked.
8. Style judge. One model call sees the writer's examples and two unlabelled texts in random order (source section and candidate) and says which reads more like the writer. If the source wins clearly, the source is returned for that section and marked close to source.
9. One voice. After every section has been chosen, a rewritten section whose rhythm stands apart from the unchanged sections gets one constrained pass, and failing that its source.
10. Reassembly. The document is validated as a whole. If it fails, only the sections responsible are put back to source. The response carries per-section outcomes, voice, judge results and the movement object.

## Metrics

- Held-out gain: the measure for the research question. A fifth of the writer's passages are held back, their generic renderings are converted using pairs built from the rest, and word overlap with the writer's own passage is compared before and after (`worker/heldOut.ts`). Run from the Profile page or `POST /api/evaluation/held-out`.
- Faithfulness: per section, how many output sentences the judge flagged, how many were reverted, and the kinds of change. For comparing models, residual flags are counted by running one fixed judge over each model's final output.
- `styleJudge`: per section, which text the blind comparison preferred and with what confidence.
- `passive`: the share of sentences with a passive construction in the source, the output and the writer's own prose.
- Word counts per section, in and out.
- Per-section `outcome`: `transformed`, `close_to_source` (the writer would not change this passage, which is a result and not a failure), `kept_as_source` (no safe rewrite) or `preserved` (header, references, bare headings).
- Per-section `scores`: meaning, style, fluency and weighted total of the selected candidate. Style is similarity to the writer's measured rhythm on a 0 to 100 scale. It is now a secondary diagnostic beside the style judge.
- `movement`: how far the expression moved from the source. Since 1 December 2026 this is a diagnostic. It is not a goal and it does not rank candidates.
- `modelCalls`, `neurons` and `wallTimeMs`.
- Meaning slips per 1,000 words, counted by hand against the source. This is the one metric that needs a human reader, and it is recorded in the log entry for the run.

## How to reproduce a run

Checks that need no network:

```sh
npm ci
npm run typecheck && npm test && npm run lint && npm run build
```

`worker/fixtures/memoBenchmark.ts` is a synthetic memo with the structure of real pasted documents, in both line-break forms. `worker/fixtures/briefingBenchmark.ts` is the older synthetic briefing with a synthetic writer. `worker/realDocuments.test.ts` runs the pipeline on the memo with a stand-in model.

Live runs against Workers AI follow the rule in DECISIONS D23. Benchmarks and model comparisons are not run against the production account. A real-document evaluation happens once per release, in production, by the owner's reviewer:

1. Sign in at tracertext.com, paste the document on the Write page and apply.
2. In the browser's network panel, save the `/api/transform` response body to a file outside the repository.
3. Record the run. The script copies numeric metadata only and drops the rewritten text and the review warnings.

```sh
node research/scripts/record-run.mjs --label <short-name> --response <saved-response.json> \
  --environment production --document "<description, no text>" --writer "<description>" \
  --worker-version <version id>
```

This writes `research/runs/<date>-<label>.json`. Then add an entry to [LOG.md](LOG.md).

## Files

- [LOG.md](LOG.md): dated, append-only experiment log. Every change to the engine gets an entry in the same commit.
- [DECISIONS.md](DECISIONS.md): design decisions and the reasons for them.
- `runs/`: one JSON file per benchmark run, metadata only.
- `scripts/record-run.mjs`: writes a run file from a `/api/transform` response.
