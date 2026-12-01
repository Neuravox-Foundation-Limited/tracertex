ALTER TABLE writing_samples ADD COLUMN kind TEXT NOT NULL DEFAULT 'written' CHECK (kind IN ('written', 'spoken', 'edited'));
