-- Add is_builtin flag to distinguish built-in providers from user-created ones
ALTER TABLE providers ADD COLUMN is_builtin INTEGER NOT NULL DEFAULT 0;

-- Mark all existing providers as built-in
UPDATE providers SET is_builtin = 1;
