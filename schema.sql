-- Scripto cloud sync (Cloudflare D1)
-- One workspace per sync key (workspace id = sha256 hex of the key).
CREATE TABLE IF NOT EXISTS projects (
  workspace TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT,
  updated_at TEXT NOT NULL,
  updated_ms INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace, id)
);

CREATE TABLE IF NOT EXISTS meta (
  workspace TEXT PRIMARY KEY,
  initialized INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);
