-- Finance → transaction SMS sent from the phone (MacroDroid / Tasker / an app) to
-- POST /api/finance/sms with a key. Only messages Finance reads as a transaction are kept;
-- they wait here until reviewed on Import (taken_at), then go after 30 days.

-- One phone key per account. Only its SHA-256 is stored; the key itself is shown once.
CREATE TABLE phone_keys (
  user_id      TEXT PRIMARY KEY,
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE phone_sms (
  user_id     TEXT NOT NULL,
  id          TEXT NOT NULL,           -- SHA-256 of the text: the same message sent twice is kept once
  body        TEXT NOT NULL,
  sender      TEXT,
  received_at TEXT NOT NULL,
  taken_at    TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX phone_sms_waiting ON phone_sms(user_id, received_at) WHERE taken_at IS NULL;
