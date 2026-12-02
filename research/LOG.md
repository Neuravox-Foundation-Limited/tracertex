# Experiment log

Dated and append-only. One entry per change or run. Each entry gives the date, commit, Worker version, what changed, the hypothesis, the metrics and the outcome, failures included. Entries are never edited after the fact. Corrections are new entries.

An entry that ships in the same commit as the change it describes cannot contain its own hash. Such entries say "this commit" and name the parent. The deploy entry that follows records the hashes.

Entries up to and including the first real-document run were reconstructed on 1 December 2026 from the owner's records and the git history. Where a figure was not recorded, the entry says so.

---

## 2026-09-20 · Statistics-only prompting

- Commit: 919fd98 (Add Writer Profile style transformation). Worker version: not recorded.
- Change: the prompt described the writer through profile statistics only.
- Hypothesis: measured statistics are enough for the model to adopt a writer's style.
- Metrics: not recorded numerically.
- Outcome: failed. Output was nearly identical to the source. The only visible change was merged paragraphs.

## 2026-09-20 · Stronger prompt plus profile-to-text context

- Commit: e6304fd (Refine calibration maturity and style transfer). Worker version: not recorded.
- Change: a more forceful instruction, and the profile rendered as prose direction.
- Hypothesis: the model was under-instructed.
- Metrics: not recorded numerically.
- Outcome: failed. Light copy-editing only.

## 2026-09-20 · Exemplar-based fingerprint

- Commit: 64ff380. Worker version: not recorded.
- Change: a StyleFingerprint with representative excerpts of the writer's calibration text, shown to the model as exemplars.
- Hypothesis: the model needs to see the writing, since numbers describing it are not enough.
- Metrics: not recorded numerically.
- Outcome: partial. Rewriting became substantial. Conversational habits and first person leaked into a formal document, and certainty changed in places.

## 2026-09-20 · Register and stance guardrails

- Commit: 9bfe85d. Worker version: not recorded.
- Change: register detection on the source, and hard checks on first person and stance.
- Hypothesis: gating on register and stance removes the leaks while keeping the rewriting.
- Metrics: not recorded numerically.
- Outcome: failed in a new way. Output was safe and collapsed back to a near copy.

## 2026-09-20 · Diagnostic run, real document and real profile

- Commit: fd2d28d. Worker version: not recorded.
- Change: candidate selection was traced. No engine change.
- Hypothesis: the near copy comes from selection, since generation had been shown to move.
- Metrics: initial candidate 88.6% sentence retention, 0% lexical change, style 37, meaning 100. Retry 75% sentence retention, 1% lexical change, style 38, meaning 92.
- Outcome: the retry was selected automatically despite its lower total. Both candidates were near copies. Movement had to become something the pipeline measures and requires.

## 2026-10-02 · Structural-first two-pass release

- Commit: 8b92366. Worker version: not recorded.
- Change: section-level generation, a structural pass before a voice pass, sentence-level reversion repair, and a normalised movement measure with its own floor.
- Hypothesis: asking for sentence architecture first, and gating on movement separately from safety, breaks the near-copy collapse.
- Metrics: on a synthetic document with a synthetic writer, 34% to 42% near-copied sentences, movement 0.34 to 0.38, about three undetected meaning slips per 1,000 words.
- Outcome: passed on the synthetic benchmark. Not yet tested on a real pasted document.

## 2026-12-01 · First real-document run in production

- Commit: 8b92366. Worker version: not recorded. Run file: `runs/2026-12-01-production-real-note-first-run.json`.
- Change: none. The owner's real 1,050 word briefing note was sent to production with the owner's real profile.
- Hypothesis: the release behaves on a real document as it did on the synthetic one.
- Metrics: HTTP 422, code GLOBAL_VALIDATION_FAILED, 81 seconds, no text returned.
- Outcome: failed. Six defects were identified by running the repository's own functions on the document: the profile was browser-local, protected terms spanned paragraph breaks, sentence openers were treated as names, the reference list and memo header were rewritten, sectioning depended on blank lines, and failure was all or nothing.
- Lesson: a self-written benchmark hid failures that real pasted documents trigger.

## 2026-12-01 · Real-document fix

- Commit: this commit and the ones around it (parent 8b92366). Hashes and Worker version are in the deploy entry below.
- Change:
  - Protected terms are extracted one line at a time. A name never spans a line break. A single capitalised word counts only where it stands inside a sentence. Names keep their acronyms and an internal "and" ("X and Y Partnership"), and drop possessives.
  - Sectioning no longer depends on blank lines. Memo header lines are one preserved block. Reference headings are recognised by what they are about ("Selected references", "Works cited", "Sources"). Preserved content gets no model call. Output keeps the writer's line-break convention.
  - A section with no safe rewrite keeps its source. A global validation failure reverts only the responsible sections. A document below the movement floor is returned and flagged.
  - Sections run in a pool of 6 (was batches of 3). Each model call has a 30 second timeout. Per-section model call counts are now correct under concurrency.
  - `/api/transform` returns per-section metadata. `/api/profile` returns the signed-in user's active profile so the Write page works in any browser.
  - Prompts, movement weights and floors, and ranking weights are unchanged, so these runs are the baseline for the style work that follows.
- Hypothesis: the six defects, and nothing in generation, caused the production failure. With them fixed the pipeline completes on the real document in both line-break forms.
- Metrics on the private real note, local run against Workers AI, stand-in fingerprint built from about 450 words of sample writing:
  - Protected terms: 79 before (75 in the blank-line form), 69 after in both forms. Terms containing a line break: 6 before, 0 after. Sentence openers listed as names: 13 before in the single-break form, 0 after.
  - Sections: 1 before in the single-break form and 16 in the blank-line form. After, 8 in both: header, six prose sections of 179, 189, 145, 125, 66 and 71 words, references.
  - Single-break form: HTTP 200, 14.9 seconds, 15 model calls, movement 0.404, structural 0.380, sentence retention 0.333, 5 sections transformed and 1 below the movement floor. Run file: `runs/2026-12-01-local-real-note-single-breaks.json`.
  - Blank-line form: HTTP 200, 15.4 seconds, 15 model calls, movement 0.384, structural 0.354, sentence retention 0.357, 4 sections transformed and 2 below the movement floor. Run file: `runs/2026-12-01-local-real-note-blank-lines.json`.
  - An earlier run of the single-break form with batches of 3 took 32.4 seconds for the same 15 calls, movement 0.355.
  - Global validation: 0 protected-fact failures and 0 hard failures in every run. No section was reverted.
  - Tests: 100 passing (73 before). Each new regression test fails on 8b92366.
- Outcome: passed. The pipeline completes on the real document in both forms, with header and references verbatim. The 66 word section of labelled list items stayed below the movement floor in all three runs. Meaning slips were not counted for these runs. A reading of one output found a few connective changes that the deterministic gates do not catch, in line with the October estimate.

## 2026-12-01 · Push of the real-document fix, deploy pending

- Commits: 08c32df (research record), f9ee809 (engine fix), d6b6852 (profile from server, section notice). Pushed to `main`.
- Worker version: production is still d87141ee-32dd-4e66-bbd3-b8a400d35744, deployed 2 October 2026 from 8b92366.
- Change: none to the engine.
- Hypothesis: a push to `main` still triggers Workers Builds after the repository moved to the Neuravox organisation.
- Metrics: 0 check runs on d6b6852 eight minutes after the push. The previous commit received a "Workers Builds: tracertext" check within one minute of its push in October.
- Outcome: failed. The Cloudflare Workers and Pages GitHub app is not installed on the new organisation, so the build connection did not follow the repository. The fix is not in production until the connection is restored and a build runs. A dry run of the Worker bundle succeeds.

## 2026-12-01 · Real-document fix deployed

- Commit: 7abfef8 (empty commit to trigger the build, on top of f9ee809 and d6b6852).
- Worker version: 957934f4-13d2-4b58-bb12-4f9f440b3141, created 07:59 UTC. This entry is a documentation commit and triggers one more build of the same code, which will carry a newer version id.
- Change: the owner installed the Cloudflare Workers and Pages GitHub app on the organisation and reconnected the repository. No engine change.
- Hypothesis: with the connection restored, a push to `main` builds and deploys.
- Metrics: "Workers Builds: tracertext" check completed with success on 7abfef8. Signed out, the site root, `/api/health` and `/api/profile` each answer 302 to the Access login.
- Outcome: passed. The fix is in production. The signed-in run on the real document with the owner's real profile is still to be done and will get its own entry and run file.

## 2026-12-01 · Production run with the real profile on the real-document fix

- Commit: 7abfef8. Worker version: 957934f4 or its rebuild 253927a6 (same code). Run file: `runs/2026-12-01-production-real-note-real-profile.json`.
- Change: none. The owner ran the real 1,050 word note in production with the real profile (version 6) and fingerprint (version 2).
- Hypothesis: with the pipeline working, the output is a usable rewrite in the writer's style.
- Metrics: HTTP 200, 35 seconds, 17 model calls, 1,107 words out. Movement 0.343, structural 0.326, sentence retention 0.452. Three sections transformed and three below the movement floor. Meaning scored 100 in five of six sections.
- Human reading: failed. The output was mechanically different, less readable than the source, and did not read like a particular writer. Four cheap moves carried the movement: passive inversion in most sentences, reordered list items, labelled imperative items turned into descriptive passives, and comma lists turned into "and" chains. At least six meaning changes sat in sections that scored meaning 100.
- Outcome: the pipeline works and the objective was wrong. The engine was rewarded for difference from the source, and it produced difference.

## 2026-12-01 · Likeness and faithfulness replace movement as the objective

- Commit: this commit and the ones around it (parent 41be9c6). Hashes and Worker version are in the deploy entry that follows.
- Change:
  - Prompts: the rule that every sentence must be rebuilt is gone, and so is voice change as an operation. A sentence changes only where the writer's examples show a different way of building it. The model is told the writer's measured passive share, the passage's length, and which paragraphs are labelled items or instructions.
  - Form gates: passive share above both the source and the writer by more than 0.1, reordered list items, comma lists turned into conjunction chains, lost labels, lost imperatives, changed paragraph count, and length outside about a tenth of the source. A created contrast word joins the existing created-cause gate.
  - Ranking: style 0.45, meaning 0.35, fluency 0.20. Movement is reported and has no weight. The corrective pass that rebuilt sentences for not having moved is removed.
  - Faithfulness judge: one model call per section, flagged sentences reverted, deterministic recheck. A failed or unreadable reply marks the section unchecked.
  - Style judge: one blind model comparison per section against the writer's examples. A clear win for the source returns the source.
  - Evidence: up to about 600 words of the writer per request, from every eligible session and every pasted sample, register first. Writing samples can be added on the Profile page (migration 0004). Calibration text held only in the original browser is uploaded once. The rhetorical summary is rebuilt when the corpus grows by a quarter or 200 words.
  - Outcomes are now transformed, close to source, kept as source and preserved.
- Hypothesis: the cheap moves came from the objective. With difference no longer rewarded, form gated, and meaning read by a model, the output stays faithful and readable, and changes less.
- Metrics, private real note, local runs against Workers AI, stand-in fingerprint from about 450 words of sample writing (writer passive share 0.125):
  - Single-break form: HTTP 200, 35.9 seconds, 23 model calls, 388 neurons, 1,058 words out against 1,050. Passive share 0.048 in the source and 0.057 in the output. Four sections transformed and two close to source (one by the style judge, one because its only changed sentence was flagged). Faithfulness: 5 sentences flagged across three sections, 4 reverted. Movement 0.129, sentence retention 0.810. Run file: `runs/2026-12-01-local-task2-real-note-single-breaks.json`.
  - Blank-line form: HTTP 200, 19.3 seconds, 23 calls, 413 neurons, 1,057 words out. Passive share 0.058. Five sections transformed and one close to source. Faithfulness: 7 flagged, 5 reverted. Movement 0.143, sentence retention 0.786. Run file: `runs/2026-12-01-local-task2-real-note-blank-lines.json`.
  - Against the production run on the old objective: output length fell from 105% of the source to 101%, sentence retention rose from 0.452 to about 0.8, and movement fell from 0.343 to about 0.13.
  - Residual faithfulness flags, counted by running the judge again over the final output: 0.
  - Six invented slips of the shapes the human reader found: the deterministic gates catch 3 on their own (agent swapped by a passive, added cause, fused label). The faithfulness judge caught 6 of 6 in a live call and did not flag the faithful control sentence.
  - Tests: 155 passing (100 before). Tests that encoded movement as a goal were rewritten to the new contract.
- Human reading (the engineer, of the single-break output): about as readable as the source and in places easier, because long sentences joined by "while" are split in two. No passive flips, no reordered lists, labels and instructions intact. The imprint of the writer is light: mostly shorter sentences, which is what the stand-in samples measure. Three small shifts remain that no check caught: "but" became "although" in one sentence, "Meanwhile" was added in one, and a "By week" time frame was moved to the end of a sentence and then detached from the clause that followed.
- Outcome: passed on faithfulness and readability. Likeness to the real writer is untested until the run is repeated in production with the real profile and more of the writer's formal prose.

## 2026-12-01 · Model comparison on the real note

- Commit: working tree of the entry above. No engine change.
- Change: the same pipeline run with three models. The Workers AI pricing page, read on 1 December 2026, has 74 priced model entries and a free allocation of 10,000 neurons a day. Nine models need a paid billing method and were excluded. Two listed candidates could not be run: `nemotron-3-120b-a12b` returned a deprecation error dated 20 November 2026, and `kimi-k2.5` resolved to a deprecated model.
- Hypothesis: a larger model is clearly more faithful and closer to the writer.
- Metrics, single-break form, same stand-in fingerprint:
  - `@cf/google/gemma-4-26b-a4b-it`: 16.2 seconds, 23 calls, 412 neurons, 1,054 words out, 4 transformed and 2 close to source, movement 0.135. Residual flags under the fixed judge: 0.
  - `@cf/qwen/qwen3.8-27b`: 38.5 seconds, 22 calls, 2,130 neurons, 1,052 words out, 5 transformed and 1 verbatim, movement 0.224. One faithfulness reply and one style judge reply could not be read. It merged paragraphs in one section. Residual flags under the fixed judge: 11.
  - `@cf/openai/gpt-oss-120b` with low reasoning effort and 1,500 extra tokens per call: 33.7 seconds, 24 calls, 2,028 neurons, 1,050 words out, 2 transformed and 4 close to source by its own style judge, movement 0.065. It replaced ordinary hyphens with non-breaking ones. Residual flags under the fixed judge: 8. Without the extra tokens its replies were empty, because reasoning used the whole limit.
  - The fixed judge was Gemma, which caught 6 of 6 invented slips. Qwen also caught 6 of 6 as a judge.
- Outcome: no switch. Neither candidate was clearly better on faithfulness or likeness, each cost about five times the neurons, and each took about twice as long. Most residual flags on the candidates were "dropped", raised where a "while" clause was split into its own sentence, so the gap is partly the judge's strictness about that one construction. Run files: `runs/2026-12-01-local-task2-model-*.json`.

## 2026-12-01 · Likeness and faithfulness release deployed

- Commits: 298d253 (evidence), cd891e8 (engine, judges, sample storage), 36ad8e4 (Add my writing, backfill).
- Worker version: bb52b19e-491c-415c-9b4c-543b77b056b1, created 08:38 UTC. This entry is a documentation commit and triggers one more build of the same code.
- Change: migration `0004_writing_samples.sql` was applied to the production D1 database before the push. No engine change beyond the commits above.
- Hypothesis: none. Deployment record.
- Metrics: "Workers Builds: tracertext" check completed with success on 36ad8e4. The `writing_samples` table and its index exist in production with 0 rows. Signed out, the site root, `/api/health` and `/api/writing-samples` each answer 302 to the Access login.
- Outcome: deployed. The production run with the real profile is still to be done. Its questions are whether the style judge prefers the rewrite when it has the real writer's examples, and how many sections come back close to source.

## 2026-12-01 · Production baseline for the evidence-size experiment: thin informal evidence

- Commit: 1dc6cba. Worker version: d52b1f32-8a00-41c1-8824-4fed86c3b6eb. Run file: `runs/2026-12-01-production-thin-informal-evidence-baseline.json`.
- Change: none. The owner ran the real note in production with the real profile (version 6) and fingerprint (version 2), which holds 340 words of the writer's prose, mostly informal.
- Hypothesis: with likeness and faithfulness as the objective and very little formal evidence of the writer, the engine has little reason to change a formal document and returns something close to it.
- Metrics: HTTP 200, 31 seconds, 22 model calls, 403 neurons. Exact sentence retention 0.738, movement 0.027. Faithfulness: 1 sentence flagged and 1 reverted. Style judge: 1 win for the rewrite at confidence 0.7 and 4 ties.
- Human reading (the owner): 0 meaning changes, no passive flips, lists and labels intact. The output is nearly the source.
- Outcome: this is the baseline condition, "thin informal evidence". Faithfulness and form hold. The engine finds almost nothing it can justify changing, and the style judge cannot separate rewrite from source on 340 mostly informal words. Later conditions add formal prose and repeat the run on the same document. The measures to compare are the style judge's wins and confidence, exact sentence retention, and the reader's verdict.
- Defect found: five sections that were almost entirely verbatim were labelled "transformed". Fixed in the next entry.

## 2026-12-01 · Honest labels for near-verbatim sections, and evidence counts in the metadata

- Commit: this commit (parent 1dc6cba).
- Change:
  - A section is labelled close to source when the style judge returns a tie, or when more than 70% of its source sentences come back word for word. The rewrite is still returned in both cases. Only the label changes.
  - `/api/transform` returns fingerprint evidence as counts: words, excerpts and sources available, words available by register, and the mean words and excerpts sent per section, by register. No text.
- Hypothesis: none about style. The labels now describe what happened, and each run records the evidence condition it ran under, which the evidence-size experiment needs.
- Metrics: 158 tests passing (155 before). Under the new rule the baseline run above would report 1 section transformed at most.
- Outcome: passed.

## 2026-12-01 · Evidence-size experiment: one formal sample added, measured before filtering

- Commit: 1d3b628. Worker version: 9572bd13-ff00-4632-a57d-d9ef597c6cb0. Run file: `runs/2026-12-01-production-formal-sample-unfiltered.json`.
- Change: none to the engine. The owner added one formal writing sample of 1,793 words. The fingerprint moved to version 3.
- Hypothesis: with formal evidence of the writer, the style judge separates rewrite from source, and more sections are rewritten.
- Metrics: HTTP 200, 25 seconds, 23 model calls, 461 neurons. Exact sentence retention 0.762. Style judge: the rewrite won two sections (0.9 and 0.7), the source won two (0.85 each), one tie. Against the thin informal baseline (1 win, 4 ties) the judge now decides four of five sections.
- Human reading (the owner): failed on voice. One section of 179 words came back in sentences of 5 to 9 words with repeated "This includes" follow-ons. The document read in two voices. A sequence marker became an additive connective and passed every check. An unclear pronoun was introduced where a noun phrase was split off.
- Outcome: more evidence made the judge decisive, and it also exposed that the evidence was being measured wrongly. See the next entry.

## 2026-12-01 · Running prose, register-specific rhythm, one voice, spoken evidence

- Commit: this commit and the ones around it (parent 1d3b628). Hashes and Worker version are in the deploy entry that follows.
- Change:
  - Evidence is filtered to running prose before it is measured or shown. Lines broken at a fixed width are rejoined.
  - Rhythm is kept per register. The draft's register picks the profile, on about 300 words of prose. With less, sentence boundaries stay as the source has them and only expression changes.
  - New gates: over-splitting (median below the writer's lower quartile, or too many short sentences), fixed boundaries when there is no matching evidence, and dropped sequence markers. New fluency penalties: repeated demonstrative openings and short tail restatements.
  - The faithfulness judge gains "connective" and "pronoun".
  - One voice: an out-of-line rewritten section gets one constrained pass, and failing that its source.
  - Spoken evidence: a "Spoken" tag, transcript cleaning, a cached thinking profile used by the voice pass and the style judge. Migration 0005 adds a `kind` column.
  - Metadata: evidence words by kind and register, the rhythm quantiles that governed, one-voice actions, and the gate codes that refused candidates.
- Hypothesis: the over-splitting came from mismeasured evidence. Measured on running prose, the writer's formal rhythm is long, the engine stops chopping, and the document reads in one voice.
- Metrics, the owner's corpus (read once from production, numbers only, file `runs/2026-12-01-owner-corpus-running-prose-filter.json`):
  - Formal: 1,969 words before and 1,334 after. Sentence length quantiles p10/p25/p50/p75/p90 were 3/5/10/14/20 and are 12/19/24/31/41. Short-sentence share was 0.39 and is 0.06.
  - Informal: 164 words before and after. Quantiles 10/15/15/25/44 and short-sentence share 0.14, unchanged.
  - The formal sample is broken at a fixed width. Rejoining lines accounts for most of the change, and dropped headings for the rest.
- Metrics, private real note, local runs, stand-in corpus with a messy pasted formal report (526 words, 444 after filtering, median 7 before and 32 after):
  - Filtered: HTTP 200, 18.1 seconds, 22 calls, 462 neurons, 1,051 words out. The over-splitting gate refused candidates in 2 sections, the contrast gate in 2, the created-cause gate in 1 and the list-order gate in 1. Exact sentence retention 0.976. Every section came back close to source. Run file: `runs/2026-12-01-local-task3-filtered.json`.
  - Unfiltered control (rhythm measured the old way, median 7, short share 0.57): 17.5 seconds, 21 calls, 453 neurons. No over-splitting refusals, since chopped text matched the mismeasured writer. The faithfulness judge flagged 8 sentences in three sections, 3 of them as unclear pronouns, and the style judge then preferred the source in those three sections. Run file: `runs/2026-12-01-local-task3-unfiltered-control.json`.
  - Filtered with a 426 word stand-in transcript: 26.3 seconds, 22 calls, 486 neurons. The thinking profile held 7 observations, one per aspect, every one with a count of 2. One section transformed, five close to source. Run file: `runs/2026-12-01-local-task3-filtered-with-spoken.json`.
  - One voice: 0 sections out of line in all three runs, because the gates stopped chopped text before that stage. The stage is covered by tests.
  - Tests: 226 passing (158 before).
  - Migration 0005 (one added column) is written and tested locally. It has not been applied to production. Sample storage works with or without the column, and only saving a spoken transcript waits for it.
- Outcome: passed on the stated aims. No chopped section, one voice, faithful. The cost is plain in the numbers: with a stand-in writer whose formal rhythm is close to the document's, the engine now changes almost nothing. Whether it finds real differences to apply depends on the owner's evidence, whose formal median of 24 words is longer than this document's.
- Open questions: a thinking profile from 426 words is generic, and counts of exactly 2 suggest the model is reporting the minimum it was asked for. It needs a real transcript of some length before it can be judged.

## 2026-12-01 · Running prose and one voice release deployed

- Commits: e46103e (evidence), f8b203c (engine, judges, thinking profile), 91665b9 (Spoken tag).
- Worker version: c2162aa1-15cb-4c85-be75-ff62bfcb1a38. This entry is a documentation commit and triggers one more build of the same code.
- Change: none beyond the commits above. Migration 0005 is not applied to production.
- Hypothesis: none. Deployment record.
- Metrics: "Workers Builds: tracertext" check completed with success on 91665b9. Signed out, the site root and `/api/health` answer 302 to the Access login.
- Outcome: deployed. The stored production fingerprint (version 3) was built from unfiltered text and is refreshed in memory on the next request, so the next production run already uses the filtered formal rhythm (median 24). Saving a spoken transcript waits for migration 0005.

## 2026-12-01 · Migration 0005 applied to production

- Commit: b98ee18 (no code change). Worker version: 5a2eb16b-0ca0-4247-afe6-f5e7c107f733.
- Change: the owner authorised migration `0005_writing_sample_kind.sql`, which adds a `kind` column to `writing_samples` (not null, default `written`, limited to written, spoken or edited). It was applied to the production D1 database.
- Hypothesis: none. Deployment record.
- Metrics:
  - Before and after: 1 row, 1,793 words, 11,353 characters, the same creation time. The existing row reads as kind `written`, register `formal`.
  - The column exists as TEXT, not null, default `written`.
  - A placeholder row was inserted with the statement the application uses for a spoken sample (kind `spoken`, register `informal`), read back, and deleted in the same command. The table is back to 1 row with the same totals, and no test row remains.
  - A row with a kind outside the three allowed values was refused by the CHECK constraint.
- Outcome: applied. Storage accepts spoken samples. The check was made at the database, because the HTTP route sits behind Access and was not exercised from here. The first signed-in save of a spoken transcript will also build the first thinking profile, which is the part still to be seen in production.

## 2026-12-02 · Incident: every transform failed for about 21 hours with the wrong error code

- Commit: this commit (parent d1f02e6). Worker version in the deploy line below.
- What happened: from about 09:40 UTC on 1 December, production `/api/transform` answered HTTP 422 with code `MODEL_RESPONSE_EMPTY` in about half a second, for drafts of any length. It was still failing at 06:15 UTC on 2 December.
- Cause: the account's free Workers AI allowance of 10,000 neurons a day was used up. Workers AI answered every call with error 4006, "you have used up your daily free allocation of 10,000 neurons". Account analytics for 1 December show 13,437 neurons across 522 calls, all between 07:00 and 10:00 UTC: 1,596 in the 07:00 hour, 7,678 in the 08:00 hour and 4,163 in the 09:00 hour. Most of it was local benchmarking for this study, which bills the same account as production: about twenty runs of the real note, a three-model comparison (2,249 neurons on one candidate and 1,999 on the other) and judge tests. Production runs by the owner account for roughly 1,500.
- Why the code was wrong: the engine caught the thrown error, logged only "Model call failed", and when no section produced anything it threw `MODEL_RESPONSE_EMPTY`, a code meant for a call that succeeds and returns no text. The error pointed at the model's reply and away from the account.
- Why it coincided with the first spoken sample: the sample was saved at 09:36 UTC, as the allowance ran out. The call that builds the thinking profile failed for the same reason. The stored fingerprint (version 4) holds 3,448 cleaned spoken words and no thinking profile. Its absence did not cause the failures, and prompt building works with and without one (largest voice prompt 13,622 characters without a profile and 17,325 with one at its maximum size).
- Not the cause: the model. `@cf/google/gemma-4-26b-a4b-it` is still listed with no deprecation notice, and the live error is the quota error, not the withdrawn-model error.
- Open point: the documentation says limits reset daily at 00:00 UTC. At 06:17 UTC on 2 December a ten word call was still refused with 4006, although analytics show 0 neurons used on 2 December. Either the reset lags or the limit is enforced over a rolling window. Recorded as observed.
- Evidence not obtained: the stored production logs. The wrangler login token is refused by the observability API. The failure was reproduced locally against the same account and with a model stand-in that throws the same error.
- Change:
  - A thrown Workers AI error is classified and logged with the provider's status and message, and no user text. New codes: `AI_QUOTA_EXHAUSTED` (HTTP 429), `AI_MODEL_UNAVAILABLE` and `AI_REQUEST_FAILED` (HTTP 503), each with a plain message. `MODEL_RESPONSE_EMPTY` now means only a successful call with no text.
  - After a quota or missing-model error no further calls are made in that run.
  - A run that loses the model part way returns what it has and reports `aiFailures` in its metadata.
  - A failed thinking profile or style summary is logged the same way and never blocks a transform. The metadata says `thinkingProfile: missing`, and one background attempt an hour rebuilds it once the model answers.
- Hypothesis: none about style. The failure is now reported as what it is.
- Metrics: 236 tests passing (226 before). Neurons used by this task: 0. Two ten word calls were made and both were refused before any inference ran.
- Outcome: fixed for reporting and resilience. The allowance itself is a limit of the free plan. Local benchmark runs now have to be budgeted against the same 10,000 neurons that serve production: about 450 per run of the real note on the current model.

## 2026-12-02 · Two production runs on the one-voice release, and a content loss bug

- Commit: 521ed4c. Fingerprint version 4, then 5. Reported by the owner's reviewer.
- Change: none. Two runs of the real note with the real profile. The second ran with a thinking profile of 8 observations built from 3,448 spoken words.
- Hypothesis: with filtered formal evidence and a thinking profile, the output moves toward the writer.
- Metrics: both HTTP 200 in 12 seconds with 24 model calls, about 490 and 508 neurons. Exact sentence retention about 0.69 in both.
- Human reading: the output is nearly the source in both runs. Edits are at the level of one connective swapped for another and a moved time phrase. The thinking profile produced no visible change.
- Failure: both runs lost content. In run 2 one section came back 12 words short with one full source sentence absent, after the faithfulness check reported 2 sentences flagged and 2 reverted. In run 1 another section came back 8 words short without the first sentence of its second paragraph. In run 2 that same sentence was attached to the end of the paragraph before.
- Outcome: the near copy is the subject of the model experiment below. The content loss is a bug in the repair, fixed in the next entry.

## 2026-12-02 · Sentence coverage: repair can no longer lose or move a sentence

- Commit: this commit (parent 521ed4c). Worker version in the deploy entry that follows.
- Cause, in two parts:
  - The model sometimes drops a sentence. A dropped sentence has no counterpart in the candidate, and the repair attached such a sentence to the nearest earlier sentence that had one, across paragraph breaks. When the judge then reported the opener of a paragraph as dropped, the repair put it back at the end of the paragraph before.
  - Nothing required a dropped sentence to come back. The repair restored it only if the unit it had been attached to happened to be reverted. If the judge flagged a different sentence, the dropped one stayed out. The gates did not see it: the content coverage gate passes at 45% of vocabulary and the length gate allowed 12%.
- Change:
  - The repair works one paragraph at a time. A source sentence is matched with, and put back into, its own paragraph only. A sentence the candidate dropped is always restored, whatever else is reverted. A candidate that does not keep the source's paragraphs is not repaired sentence by sentence.
  - A new deterministic check, sentence coverage: every source sentence must be accounted for in the output (kept, rewritten, split or merged), in the same paragraph and in the same order, and the section may not be more than 5% shorter than its source. It is a gate on every candidate, which triggers the repair, and it is run again on every rewritten section after all repairs and extra passes. A section that fails that last check is returned as its source, with the reason in the metadata.
  - The prompts no longer allow the order of points inside a paragraph to change.
- Hypothesis: none about style. No section can come back with a sentence missing or in the wrong paragraph.
- Metrics: both production shapes are reproduced with invented text. On the deployed code the first loses the sentence and the second moves the paragraph opener into the paragraph before. On this commit both restore it in place. 249 tests passing (236 before). Tests that used reordered sentences as a harmless change were given a different harmless change, because reordering is now refused.
- Outcome: fixed. Neurons used: 0.

## 2026-12-02 · Sentence coverage fix deployed

- Commit: 533d920. Worker version: 952450d4-2956-4788-a1e8-4118e32a161c.
- Change: none beyond the commit. Deployment record.
- Metrics: the build check passed. Signed out, `/api/health` answers 302 to the Access login.
- Outcome: deployed before any neurons were spent on the experiment below.

## 2026-12-02 · Model experiment: a 120B model in place of the current one for generation

- Commit: 533d920 (engine unchanged). Local runs on Workers AI as an owner-approved exception to D23. Question and decision rule: DECISIONS D24.
- Change: none to the repository's engine. For these runs only, generation calls went to `@cf/openai/gpt-oss-120b` with low reasoning effort and 1,500 extra output tokens per call, which the model needs or its replies are empty. Both judges stayed on Gemma. Non-breaking hyphens and spaces in the model's replies were normalised to ordinary ones. Prompts, gates and judges were the repository's own.
- Candidates considered, from the pricing page read on 2 December, with the estimated neurons for one run of the real note with judges on Gemma: `gpt-oss-120b` about 1,800, `llama-3.3-70b` about 2,300, `qwen3.8-27b` about 3,300, `qwq-32b` about 3,100, `deepseek-r1-distill-qwen-32b` about 4,200, `mistral-small-3.1-24b` about 1,700, `llama-4-scout-17b` about 1,600, `gpt-oss-20b` about 1,050, `glm-4.7-flash` about 580, `qwen3-30b-a3b` about 510. The DeepSeek V4, GLM 5 and Kimi 2.6 and 2.7 models need a paid billing method. `nemotron-3-120b` and `kimi-k2.5` returned deprecation errors on 1 December. Only `gpt-oss-120b` among the larger models fits two runs in 4,500 neurons.
- Hypothesis: if the model is the limit, a much larger one changes more and the changes read like the writer.
- Evidence used: the owner's real fingerprint (version 5) and thinking profile (8 observations from 3,448 spoken words), read from production into a private file and deleted afterwards. Formal rhythm in force: median 24 words, lower quartile 19, short-sentence share 0.06.
- Metrics:
  - Run 1: HTTP 200, 45.5 seconds, 22 calls, 1,846 neurons (1,735 generation, 111 judges). 1,052 words out against 1,050. Exact sentence retention 0.833. One section transformed, four close to source, one verbatim. Faithfulness flagged 4 sentences, all as changed connectives, and reverted 6. Gates refused candidates for paragraphs, sentence coverage, contrast and length. Coverage passed on every rewritten section. Style judge: rewrite 1 (0.75), source 2 (0.85 and 0.7), tie 2. Run file: `runs/2026-12-02-experiment-gpt-oss-120b-run-1.json`.
  - Run 2: HTTP 200, 33.8 seconds, 18 calls, 1,738 neurons (1,675 generation, 63 judges). 1,051 words out. Exact sentence retention 0.786. Two sections transformed, one close to source, two verbatim, one kept as source because the model merged its paragraphs. Faithfulness flagged 3 sentences and reverted 6. Coverage passed on every rewritten section. Style judge: rewrite 2 (0.7 and 0.75), tie 1. Run file: `runs/2026-12-02-experiment-gpt-oss-120b-run-2.json`.
  - Comparison, the current model in production the same day: exact sentence retention about 0.69 in both runs, about 500 neurons and 12 seconds each.
  - Cost: 3,584 neurons in total, inside the free allocation, so no charge. At the list price of $0.011 per 1,000 neurons this is about 4 US cents. The day's total before the experiment was 1,246.
  - Not run: the third arm, for lack of budget. The motivation statement benchmark, because its file was not present.
- Human reading (the engineer, both outputs against the source): the larger model changed less than the current one, and what it changed is no closer to a person's writing. Its main move is to join sentences with a comma or "and", which follows the writer's longer measured sentences in number only. Two of the joins are comma splices, one adds a causal "as" the source does not have, and one puts "moreover" in the middle of a sentence. None of these was caught by a gate. It also merged paragraphs twice and wrote typographic apostrophes where the source has plain ones.
- Outcome: the design is the limit, and the model is not. A model more than four times the size, at nearly four times the cost and three times the wall time, produced a nearer copy with clumsier edits. The engine tells the model very precisely what it may not do and gives it measurements of sentence length, and it gives it little it can act on about how this writer would put a given point. The model stays as it is.
- Found along the way, for the next task: the gates do not catch comma splices, a causal "as", or "moreover" used as a mid-sentence joiner, and they do not hold the source's apostrophe style.

## 2026-12-02 · Transfer pairs, a held-out measure, and three gates

- Commit: this commit and the next (parent 9b57ffd). Hashes and Worker version are in the deploy entry that follows.
- Change:
  - Transfer pairs: passages of one to three sentences from every style-eligible written source, each paired with a model-written generic rendering. Filter: a pair is dropped when its generic side is missing, nearly identical to the original (85% of the word sequence shared), differs in facts or names, or differs in length by more than a third. Windows of cleaned speech give spoken pairs. Speech the writer then edited gives natural pairs.
  - The voice pass shows five pairs chosen by register and sentence function in place of exemplars, when at least four usable pairs exist. The construction pass and every gate, judge and check are as they were.
  - Thinking profile: contrast and three instances required, one observation per aspect, rules versioned so older profiles rebuild.
  - Gates: created comma splice, introduced causal "as" or "since", connective placed mid-sentence.
  - Held-out check, as an endpoint and a button on the Profile page. Numbers only.
  - Storage in two new tables (migration 0006). Pairs are built on request, not automatically, because building costs model calls.
  - Metadata: pairs available and shown, by register, and the thinking profile's state.
- Hypothesis: shown the task done several times by the writer, the model makes changes that move a generic passage toward the writer's own wording. The held-out gain is the test.
- Metrics, stand-in corpus and stand-in model only (four synthetic calibration texts, one messy pasted report, one transcript, with a rule-based stand-in for the model that was made to fail on purpose in three ways):
  - 34 passages in 6 model calls. 19 pairs kept: 13 formal, 1 informal, 5 spoken, 0 natural. 15 rejected: 7 identical, 4 with a missing generic side, 4 for length, 0 for facts or names. Run file: `runs/2026-12-02-stand-in-pair-build.json`.
  - Held-out check on 20 stand-in pairs: 4 held back, 4 converted. A stand-in converter that writes the passage as the writer has it scores an overlap gain above 0.3 with 4 of 4 improved. One that changes nothing scores a gain of 0.
  - Tests: 295 passing (249 before).
  - Migration 0006 (two new tables) is written. It has not been applied to production. Without it the voice pass uses exemplars as before, and the build route answers that the database needs an update and makes no model call.
- Not measured: anything on a real model or the owner's corpus. No live call was made. The owner's reviewer builds the pairs and runs the held-out check in production, and that run is the first real data point for the research question.
- Neurons used: 0.

## 2026-12-02 · Transfer pairs release deployed

- Commits: 5111e90 (pairs, held-out check, gates, thinking profile rules), b239efb (storage, routes, Profile page).
- Worker version: a813d3d7-69e0-4447-8a21-0003a053eaec. This entry is a documentation commit and triggers one more build of the same code.
- Change: none beyond the commits. Migration 0006 is not applied to production.
- Metrics: the build check passed. Signed out, `/api/health` and `/api/transfer-pairs` answer 302 to the Access login. Neurons used by this task: 0. The day's total stands at 4,830.
- Outcome: deployed and inert until the migration is applied and the pairs are built. Until then every transform runs as before, on exemplars.

## 2026-12-02 · Migration 0006 applied to production

- Commit: e3568c7 (no code change). Worker version: 40ac6fcb-534a-4c76-b3f0-17e8b86e9184.
- Change: the owner authorised migration `0006_transfer_pairs.sql`. It was applied to the production D1 database. It creates two tables, `transfer_pairs` and `transfer_pair_builds`, and one index. It alters no existing table.
- Hypothesis: none. Deployment record.
- Metrics:
  - Tables before: `session_metrics`, `sessions`, `settings`, `style_fingerprints`, `transformations`, `users`, `writer_profiles`, `writer_profiles_legacy`, `writing_samples`. Tables after: the same nine and the two new ones.
  - Row counts after: users 1, sessions 10, session_metrics 10, writer_profiles 6, writer_profiles_legacy 0, style_fingerprints 5, writing_samples 2, settings 0, transformations 0. Both new tables hold 0 rows.
  - The query meant to capture row counts before the migration failed on its output format, so there is no before-count from this step. The after-counts agree with every figure recorded earlier the same day: the latest fingerprint is version 5, there are 2 writing samples of 1,793 and 3,555 words, 2 sessions hold final text, and the active profile is version 6. The migration ran four statements, all of them creating new objects.
  - No pending migrations remain.
- Outcome: applied. Model calls made: 0. Neurons used: 0. Pairs can now be built from the Profile page.

## 2026-12-02 · Production: transfer pairs built, held-out check run

- Commit: e3568c7 with migration 0006 applied. Reported by the owner's reviewer.
- Change: none. Pairs were built from the owner's corpus and the held-out check was run.
- Hypothesis: conditioning on transfer pairs moves a generic rendering toward the writer's own passage.
- Metrics: held-out word overlap with the writer's passage was 0.69 for the generic rendering and 0.69 after conversion. 0 of 3 held-out passages moved closer.
- Outcome: failed. No gain. With the four earlier methods this makes five conditioning methods that produced a near copy or a worse text. The trigger named in D26 for revisiting that decision is met. The next step is the input the research question is about and that none of the five used: the writer's own revisions.

## 2026-12-02 · Revision traces become data

- Commit: this commit (parent 9c056fd). Worker version in the deploy entry that follows.
- Change:
  - Revision pairs are derived in the browser from recorded editing events. A revision episode starts when the writer deletes or replaces text and runs through what they type in the same place without a pause of more than two seconds. Each episode gives one pair: the sentence before and the sentence after. Typo fixes (one or two characters inside one word), pure additions, pure deletions and episodes containing a paste are left out.
  - Pairs are uploaded when a calibration session completes, and once for each genuine session still held in the browser.
  - On the Write page, the writer's changes to TracerText's output are stored as pairs of kind `post_edit` when they copy, export or press "Save my edits".
  - Server: two new tables (migration 0007), user-scoped. Each saved session triggers at most one model call that turns its pairs into preference statements of the form "prefers X where the text had Y", each with a count. At most 20 are kept. A statement seen once is dropped unless a post-edit shows it.
  - Everything works before the migration is applied: uploads answer that the database needs an update, no model call is made, and the browser tries again on a later visit.
  - The engine does not read the preferences yet.
- Hypothesis: none yet. This makes the research input exist. Whether it helps is what the controlled test will measure.
- Metrics: 345 tests passing (295 before), all on the stand-in model. Neurons used: 0.
- Outcome: built. Migration 0007 is written and not applied.

## 2026-12-02 · Revision traces release deployed

- Commit: f4c22c9. Worker version: c6a46cdd-3cfd-4890-8ad3-572352061dad.
- Change: none beyond the commit. Migration 0007 is not applied to production.
- Metrics: the build check passed. Signed out, `/api/health` answers 302 to the Access login. Neurons used: 0.
- Outcome: deployed. Until the migration is applied, revision pairs are derived in the browser and not stored.

## 2026-12-02 · Checklist, draft then revise, three conditions, held-out check v2

- Commit: this commit (parent f4c22c9). Worker version in the deploy entry that follows.
- Change:
  - Style checklist: fixed schema, at least two quotations per entry, each checked against the writer's text. Built with the fingerprint by one model call when the written corpus changes. Stored in the fingerprint and never logged.
  - The second pass revises against the checklist and the preference statements, scores itself on up to five criteria and fixes the weakest. The score line is read and removed.
  - The thinking profile is no longer sent to generation or to the style judge, and no model call is spent on rebuilding it.
  - Examples: register, then a seeded random draw. Not content or function.
  - `condition` and `seed` parameters on `/api/transform`, recorded in metadata.
  - Held-out check v2 with three conditions, sources held back whole, and three measures.
- Hypothesis: stated in the protocol in README.md. Not tested here.
- Metrics: 367 tests passing (345 before), all on the stand-in model. No result of the controlled test is recorded, because the criterion for support is not yet stated. Neurons used: 0.
- Not done, because the owner's instruction was cut off part way through Part C item 3: the criterion for support in the protocol, and Part D, the readability question that Part B refers to.
- Outcome: built and waiting on the rest of the instruction.

## 2026-12-02 · Checklist and conditions release deployed

- Commit: bd9a7e1. Worker version: eab788b8-ca14-424c-9a2b-838e0a144fe3.
- Change: none beyond the commit.
- Metrics: the build check passed. Signed out, `/api/health` answers 302 to the Access login. The day's neuron total stood at 5,444 before and after. Neurons used: 0.
- Outcome: deployed.

## 2026-12-02 · Migration 0007 applied to production

- Commit: none. Authorised by the owner in writing on this date.
- Change: `npx wrangler d1 migrations apply tracertext --remote` ran 0007_revision_pairs.sql. Four statements, all creating new objects: the tables `revision_pairs` and `style_preferences`, and one index.
- Metrics:
  - Both new tables exist and hold 0 rows.
  - Row counts after: users 1, sessions 10, session_metrics 10, writer_profiles 6, writer_profiles_legacy 0, style_fingerprints 6, writing_samples 2, settings 0, transformations 0, transfer_pairs 28, transfer_pair_builds 1.
  - The query meant to capture row counts before the migration failed, so there is no before-count from this step. Against the counts logged after migration 0006, every table agrees except `style_fingerprints`, which went from 5 to 6. A new fingerprint version is written when the application rebuilds the fingerprint, which the release deployed earlier today does on first use. The migration contains no statement that touches an existing table.
  - Model calls: 0. Neurons used: 0.
- Outcome: applied. Revision pairs are now stored when a session completes and when the writer saves edits to an output.

## 2026-12-02 · Criterion for the controlled test fixed, and the counts it needs

- Commit: this commit (parent bd9a7e1).
- Change:
  - The owner's criterion for support, the negative result and the secondary comparison are written into the protocol in README.md, with the two seeds 20261202 and 20261203. Decisions D31 and D32.
  - The three-condition check now reports each comparison passage by passage: on how many held-out passages traces came closer than checklist, and checklist closer than exemplars, by each measure. The earlier report gave only each condition against the generic rendering, which cannot decide a majority of passages between two conditions.
  - The rule is one function with fixed seeds and thresholds (`src/profile/protocol.ts`). The Profile page runs both seeds and shows the counts and the outcome.
  - No change to generation, gates or judges.
- Hypothesis: as in the protocol. Not tested here.
- Metrics: 374 tests passing (367 before), all on the stand-in model. No run of the check has been made on any real corpus. Neurons used: 0.
- Not done: Part D. The owner's second message was also cut off, in Part D item 1, after "which let clumsy clause-joining". No readability check is built.
- Outcome: the test is ready for the owner's reviewer to run once.

## 2026-12-02 · Criterion release deployed

- Commits: 0abc1d0 and 61c5d29. Worker version: 35450673-048e-451d-9ea5-156efbcb3066.
- Change: 0abc1d0 did not compile, because one state type in the Profile page lacked a value. 61c5d29 adds it. Production was never served from 0abc1d0.
- Metrics: the build check passed on 61c5d29. Signed out, `/api/health` answers 302 to the Access login. 374 tests passing. Neurons used: 0.
- Outcome: deployed.
