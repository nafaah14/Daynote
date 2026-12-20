-- Every message the phone sent and what happened to it, for Import → phone setup → History.
-- Kept ones point at their phone_sms row (sms_id); a dropped one keeps its text with every digit
-- hidden (masked) — enough to see the wording, never an OTP. Pruned after 30 days.
CREATE TABLE phone_log (
  user_id      TEXT NOT NULL,
  at           TEXT NOT NULL,
  result       TEXT NOT NULL,   -- kept | repeat | empty | not_transaction | too_long | limited
  sms_id       TEXT,
  masked       TEXT,
  content_type TEXT,
  length       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX phone_log_user ON phone_log(user_id, at);
