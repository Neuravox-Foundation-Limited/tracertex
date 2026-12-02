-- Transfer pairs: a short passage of the user's own writing beside a generic
-- rendering of it. They show the engine what this writer does differently.
-- Built on request, cached, and rebuilt only when the corpus changes.
CREATE TABLE transfer_pairs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  source_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('written', 'spoken', 'edited')),
  register TEXT NOT NULL CHECK (register IN ('formal', 'informal')),
  origin TEXT NOT NULL CHECK (origin IN ('generated', 'natural')),
  sentence_function TEXT NOT NULL,
  neutral TEXT NOT NULL,
  original TEXT NOT NULL,
  neutral_words INTEGER NOT NULL,
  original_words INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_transfer_pairs_user ON transfer_pairs(user_id);

-- One row per user: which corpus the stored pairs were built from, and the
-- numbers from the build and from the last held-out check. Numbers only.
CREATE TABLE transfer_pair_builds (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  corpus_key TEXT NOT NULL,
  built_at TEXT NOT NULL,
  summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
  held_out_json TEXT
);
