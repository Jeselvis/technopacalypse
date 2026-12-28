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

-- Shared party gold per room
CREATE TABLE IF NOT EXISTS room_gold (
  room_code TEXT PRIMARY KEY,
  gold      INTEGER NOT NULL DEFAULT 100
);

-- Shared party inventory per room
CREATE TABLE IF NOT EXISTS room_inventory (
  room_code TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  qty       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_code, item_id)
);

-- Items left at locations (sold/dropped with returnChance)
CREATE TABLE IF NOT EXISTS room_location_items (
  room_code TEXT NOT NULL,
  node_id   TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  qty       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_code, node_id, item_id)
);

-- Global shop stock for limited items (restocks: false)
CREATE TABLE IF NOT EXISTS shop_stock (
  item_id TEXT PRIMARY KEY,
  qty     INTEGER NOT NULL
);

INSERT OR IGNORE INTO shop_stock (item_id, qty) VALUES ('rum_ham', 1);

-- How far the party has got at each location
-- state: undiscovered | active | cleared | controlled. install: JSON { type, level }
CREATE TABLE IF NOT EXISTS room_places (
  room_code TEXT NOT NULL,
  node_id   TEXT NOT NULL,
  state     TEXT NOT NULL DEFAULT 'active',
  chaos     INTEGER NOT NULL DEFAULT 0,
  install   TEXT,
  PRIMARY KEY (room_code, node_id)
);

-- Once-only events that have happened to the party
CREATE TABLE IF NOT EXISTS room_events (
  room_code TEXT NOT NULL,
  event_id  TEXT NOT NULL,
  PRIMARY KEY (room_code, event_id)
);

-- Boss battle sessions (one per room, overwritten when new fight starts)
CREATE TABLE IF NOT EXISTS battle_sessions (
  room_code    TEXT PRIMARY KEY,
  boss_id      TEXT NOT NULL,
  round        INTEGER NOT NULL DEFAULT 1,
  boss_hp      INTEGER NOT NULL,
  party_hp     TEXT NOT NULL DEFAULT '{}',
  session_data TEXT NOT NULL DEFAULT '{}',
  status       TEXT NOT NULL DEFAULT 'picking'
);

-- Per-round action picks (cleared after each round resolves)
CREATE TABLE IF NOT EXISTS battle_picks (
  room_code TEXT NOT NULL,
  round     INTEGER NOT NULL,
  user_id   TEXT NOT NULL,
  hero_id   TEXT NOT NULL,
  action    TEXT NOT NULL,
  PRIMARY KEY (room_code, round, user_id)
);

-- Kevin is a real boy
INSERT OR IGNORE INTO users (id, username, pass_hash, salt)
VALUES ('kevin-bot', 'Kevin', '', '');
