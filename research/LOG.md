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
