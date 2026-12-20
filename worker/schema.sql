CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  username   TEXT UNIQUE NOT NULL,
  pass_hash  TEXT NOT NULL,
  salt       TEXT NOT NULL,
  created_at INTEGER DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS rooms (
  code            TEXT PRIMARY KEY,
  created_by      TEXT NOT NULL,
  created_at      INTEGER DEFAULT (unixepoch()),
  kevin_greeted   INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS votes (
  room_code TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  node_id   TEXT NOT NULL,
  PRIMARY KEY (room_code, user_id)
);

-- Kevin is a real boy
INSERT OR IGNORE INTO users (id, username, pass_hash, salt)
VALUES ('kevin-bot', 'Kevin', '', '');
