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
