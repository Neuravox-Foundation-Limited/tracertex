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
