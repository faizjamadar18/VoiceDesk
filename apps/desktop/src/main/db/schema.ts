/** Version 1 schema. Timestamps are ISO-8601 UTC strings. */
export const V1_SCHEMA = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  mode TEXT NOT NULL DEFAULT 'dictate',
  app_name TEXT,
  app_icon TEXT,
  prompt TEXT NOT NULL DEFAULT '',
  reply TEXT NOT NULL DEFAULT '',
  tool TEXT,
  duration_seconds REAL,
  word_count INTEGER NOT NULL DEFAULT 0,
  language TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  tool_name TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(session_id, sequence)
);

CREATE TABLE session_insights (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  source_updated_at TEXT NOT NULL,
  metrics_json TEXT NOT NULL
);

CREATE INDEX sessions_user_created_idx ON sessions(user_id, created_at DESC);
CREATE INDEX sessions_deleted_idx ON sessions(deleted_at);
CREATE INDEX turns_session_sequence_idx ON turns(session_id, sequence);
CREATE INDEX session_insights_user_idx ON session_insights(user_id);
`

/**
 * Version 2 scheduling schema. Timestamps are INTEGER epoch ms UTC for
 * fire-time arithmetic, matching VoiceOS scheduling tables.
 */
export const V2_SCHEDULING_SCHEMA = `
CREATE TABLE IF NOT EXISTS scheduled_items (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  kind          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  title         TEXT NOT NULL,
  payload_json  TEXT NOT NULL,
  timezone      TEXT NOT NULL,
  next_fire_at  INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_items_due
  ON scheduled_items(status, next_fire_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_items_user
  ON scheduled_items(user_id, status);

CREATE TABLE IF NOT EXISTS scheduled_fires (
  id             TEXT PRIMARY KEY,
  item_id        TEXT NOT NULL,
  occurrence_key TEXT NOT NULL,
  state          TEXT NOT NULL,
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_error     TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE(item_id, occurrence_key)
);
CREATE INDEX IF NOT EXISTS idx_scheduled_fires_state
  ON scheduled_fires(state);

CREATE TABLE IF NOT EXISTS user_notifications (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL,
  item_id          TEXT,
  fire_id          TEXT,
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,
  spoken_text      TEXT,
  meta_json        TEXT,
  created_at       INTEGER NOT NULL,
  spoken_at        INTEGER,
  presented_at     INTEGER,
  present_attempts INTEGER NOT NULL DEFAULT 0,
  read_at          INTEGER
);
CREATE INDEX IF NOT EXISTS idx_user_notifications_user
  ON user_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_notifications_queue
  ON user_notifications(user_id, presented_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_fire
  ON user_notifications(fire_id) WHERE fire_id IS NOT NULL;
`
