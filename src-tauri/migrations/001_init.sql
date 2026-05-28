-- 001_init.sql

CREATE TABLE IF NOT EXISTS providers (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    base_url    TEXT NOT NULL,
    auth_type   TEXT NOT NULL DEFAULT 'Bearer',
    status      TEXT NOT NULL DEFAULT 'active',
    config      TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS api_keys (
    id              TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(8)))),
    provider_id     TEXT NOT NULL REFERENCES providers(id),
    alias           TEXT NOT NULL,
    keyring_key     TEXT NOT NULL UNIQUE,
    balance_cache   REAL,
    last_checked_at TEXT,
    is_valid        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
    id              TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    module          TEXT NOT NULL,
    provider_id     TEXT NOT NULL,
    api_key_id      TEXT NOT NULL REFERENCES api_keys(id),
    status          TEXT NOT NULL DEFAULT 'pending',
    input_params    TEXT NOT NULL,
    remote_job_id   TEXT,
    error_message   TEXT,
    cost_tokens     INTEGER,
    cost_usd        REAL,
    retry_count     INTEGER NOT NULL DEFAULT 0,
    max_retries     INTEGER NOT NULL DEFAULT 3,
    progress        REAL NOT NULL DEFAULT 0,
    progress_message TEXT,
    started_at      TEXT,
    completed_at    TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tasks_status   ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_module   ON tasks(module);
CREATE INDEX IF NOT EXISTS idx_tasks_created  ON tasks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_provider ON tasks(provider_id);

CREATE TABLE IF NOT EXISTS assets (
    id              TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    task_id         TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    asset_type      TEXT NOT NULL,
    local_path      TEXT NOT NULL,
    thumbnail_path  TEXT,
    file_size       INTEGER,
    duration_ms     INTEGER,
    width           INTEGER,
    height          INTEGER,
    metadata        TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_assets_task ON assets(task_id);
CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(asset_type);

CREATE TABLE IF NOT EXISTS settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO providers VALUES
    ('openai',     'OpenAI',     'https://api.openai.com',      'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('anthropic',  'Anthropic',  'https://api.anthropic.com',   'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('runway',     'Runway',     'https://api.runwayml.com',    'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('elevenlabs', 'ElevenLabs', 'https://api.elevenlabs.io',   'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('suno',       'Suno',       'https://studio-api.suno.ai',  'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('heygen',     'HeyGen',     'https://api.heygen.com',      'Bearer', 'active', NULL, datetime('now'), datetime('now')),
    ('deepseek',   'DeepSeek',   'https://api.deepseek.com',    'Bearer', 'active', NULL, datetime('now'), datetime('now'));
