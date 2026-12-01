-- Writing the user wrote themselves, without AI, pasted in as extra style
-- evidence. Language only: it never feeds the interaction or composition
-- profile, sessions or onboarding.
CREATE TABLE writing_samples (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  register TEXT NOT NULL CHECK (register IN ('formal', 'informal')),
  text TEXT NOT NULL,
  word_count INTEGER NOT NULL,
  attested_own INTEGER NOT NULL CHECK (attested_own = 1),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_writing_samples_user_created_at ON writing_samples(user_id, created_at DESC);
