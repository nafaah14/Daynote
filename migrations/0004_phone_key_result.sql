-- What happened to the last message the phone sent (kept / repeat / empty / not a transaction),
-- shown in Import → phone setup so a wrong body in the automation is easy to see.
ALTER TABLE phone_keys ADD COLUMN last_result TEXT;
