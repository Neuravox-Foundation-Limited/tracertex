# TracerText research record

TracerText is a live product and also a study of low-resource personal authorship style transfer. This folder is the record that a later publication will draw on. It holds numbers and descriptions only. The repository is public, so no user drafts, calibration text, exemplars, outputs or email addresses are stored here.

## Research questions

Working question: do a writer's own revision traces improve personal style transfer over finished exemplars alone, when only a few hundred words of their writing are available, and does the learned style hold across registers?

Secondary question: how much genuine writing is needed before gains flatten?

The question was narrowed on 1 December 2026. The reasoning is in [DECISIONS.md](DECISIONS.md).

## The system in one page

A writer completes four short calibration tasks in the app's editor (personal, explanation, argument, revision). The editor records every insertion, deletion, replacement, cursor move and pause locally in the browser. From these sessions the app builds two things.

- A Writer Profile: aggregate measurements of interaction, language and composition, including sentence and paragraph revision rates.
- A StyleFingerprint: sentence rhythm statistics measured on the finished calibration text, plus a small set of representative excerpts used as exemplars.

The profile and fingerprint are stored in Cloudflare D1. Raw keystroke events stay in the browser. At present the engine conditions on finished text (rhythm and exemplars) and on two coarse composition rates from the profile. Revision traces themselves do not yet reach the engine. Closing that gap is what the working question tests.

To rewrite a draft, the Worker runs this pipeline.

1. Sectioning (`worker/styleSections.ts`). The draft is split at headings into sections of at most 250 words. Memo header lines and everything from a reference heading onwards are preserved verbatim and never sent to the model. Blank-line and single-line-break documents give the same sections.
2. Generation per section (`worker/styleTransformer.ts`, `worker/stylePrompts.ts`). Pass 1 changes sentence architecture toward the writer's measured rhythm. Pass 2 audits pass 1 by measurement and applies voice. A bounded third pass rebuilds sentences that are still near copies. The model is `@cf/google/gemma-4-26b-a4b-it` on Workers AI.
3. Safety gates (`worker/styleGuards.ts`). Every candidate is checked deterministically against its source: numbers, dates, currency, citations, URLs, names and acronyms, stance and modality, negation, limits and conditions, causal links, first person, length and content coverage. A candidate that fails is repaired by reverting only its offending sentences (`worker/styleRepair.ts`).
4. Movement (`worker/styleMovement.ts`). How far the expression moved from the source is measured separately from safety and from style similarity: sentence retention, clause order, sentence boundaries, openings, vocabulary and paragraphs, combined into a score between 0 and 1 with a floor of 0.3.
5. Selection. Candidates that pass safety, fluency and the movement floor are ranked by style similarity, capped movement, meaning and fluency. A section with no safe candidate keeps its source.
6. Reassembly. The document is validated as a whole. If it fails, only the sections responsible are put back to source. The response carries per-section outcomes and the movement object.

## Metrics

- `movement`: the document-level movement object returned by `/api/transform`. `movementScore` and `structuralScore` are the headline figures. `sentenceRetention` is the share of source sentences that survive as near copies.
- Per-section `outcome`: `transformed`, `below_movement_floor`, `kept_as_source` or `preserved` (header, references, bare headings).
- Per-section `scores`: meaning, style, fluency, movement and weighted total of the selected candidate. Style is similarity to the writer's measured rhythm on a 0 to 100 scale.
- `modelCalls` and `wallTimeMs`.
- Meaning slips per 1,000 words, counted by hand against the source. This is the one metric that needs a human reader, and it is recorded in the log entry for the run.

## How to reproduce a run

Checks that need no network:

```sh
npm ci
npm run typecheck && npm test && npm run lint && npm run build
```

`worker/fixtures/memoBenchmark.ts` is a synthetic memo with the structure of real pasted documents, in both line-break forms. `worker/fixtures/briefingBenchmark.ts` is the older synthetic briefing with a synthetic writer. `worker/realDocuments.test.ts` runs the pipeline on the memo with a stand-in model.

A live run against Workers AI:

1. Production: sign in at tracertext.com, paste the document on the Write page and apply. In the browser's network panel, save the `/api/transform` response body to a file outside the repository.
2. Local: write a scratch Worker outside the repository with only an `ai` binding that imports `transformWithProfile` from `worker/styleTransformer.ts`, build a fingerprint with `buildStyleFingerprint`, and run it under `wrangler dev`. The AI binding always calls the remote service and bills the account.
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
