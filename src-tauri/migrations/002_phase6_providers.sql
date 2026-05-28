-- Add Phase 6+ providers: Replicate, DeepL
-- Note: suno and heygen are already seeded in 001_init.sql
INSERT OR IGNORE INTO providers (id, name, base_url, auth_type, status, config, created_at, updated_at) VALUES
    ('replicate', 'Replicate', 'https://api.replicate.com', 'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('deepl',     'DeepL',     'https://api.deepl.com',     'Bearer', 'active', NULL, datetime('now'), datetime('now'));
