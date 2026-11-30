-- Daybook on Cloudflare D1 (replaces Firestore). One row per account, per signed-in device,
-- per record and per small per-user document. Ids of accounts are the old Firebase uids, so
-- each device's local copy (keyed by uid) carries straight over.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- NULL until the first sign-in after the move, which checks the password with the old
  -- Firebase project once and then keeps its own hash (functions/api/_lib/auth.js).
  password_hash TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- A signed-in device. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,          -- public id, shown in Settings → Signed in devices
  token_hash   TEXT NOT NULL UNIQUE,
  user_id      TEXT NOT NULL REFERENCES users(id),
  device_id    TEXT,
  label        TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Every record in the app (the envelope in src/core/db/schema.js), whole, as JSON in `body`.
-- The columns beside it are copies the server needs to search by: delta sync (updated_at) and
-- the reminder sender (due_at, snooze_until, type).
CREATE TABLE records (
  user_id      TEXT NOT NULL,
  id           TEXT NOT NULL,
  type         TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  due_at       TEXT,
  snooze_until TEXT,
  body         TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX records_sync   ON records(user_id, updated_at, id);
-- The reminder sender asks these every 5 minutes: (user, time) so it reads only what is due.
CREATE INDEX records_due    ON records(user_id, due_at) WHERE due_at IS NOT NULL;
CREATE INDEX records_snooze ON records(user_id, snooze_until) WHERE snooze_until IS NOT NULL;
CREATE INDEX records_type   ON records(user_id, type);

-- Small documents outside the records collection: security/main (PIN check),
-- mvNetwork/network (MV Network backup), fileOrganizerFolders|Files|Meta/*.
CREATE TABLE user_docs (
  user_id    TEXT NOT NULL,
  col        TEXT NOT NULL,
  id         TEXT NOT NULL,
  body       TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, col, id)
);

-- Google Drive refresh tokens (File Organizer → Drive scan). Never sent to the browser.
CREATE TABLE drive_tokens (
  user_id       TEXT PRIMARY KEY,
  refresh_token TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- Sign-in attempts, for the per-email and per-IP limits. Old rows are pruned on sign-in.
CREATE TABLE sign_in_log (
  email TEXT NOT NULL,
  ip    TEXT,
  ok    INTEGER NOT NULL,
  at    TEXT NOT NULL
);
CREATE INDEX sign_in_log_email ON sign_in_log(email, at);
CREATE INDEX sign_in_log_ip    ON sign_in_log(ip, at);
