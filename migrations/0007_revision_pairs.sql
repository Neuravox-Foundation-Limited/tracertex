CREATE TABLE revision_pairs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('calibration', 'speak_edit', 'post_edit')),
  register TEXT NOT NULL CHECK (register IN ('formal', 'informal')),
  before_text TEXT NOT NULL,
  after_text TEXT NOT NULL,
  removed TEXT NOT NULL,
  inserted TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_revision_pairs_user_session ON revision_pairs(user_id, session_id);
CREATE TABLE style_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  preferences_json TEXT NOT NULL CHECK (json_valid(preferences_json)),
  updated_at TEXT NOT NULL
);
