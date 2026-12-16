-- Files kept in R2 (binding FILES, bucket daybook-files), one row each: Canvas board images and
-- the PDFs made from boards. `owner_id` is the record the file belongs to (canvas.board or
-- canvas.pdf); the object key is <user>/<owner>/<file>. When the owner record has been in the
-- trash past its days (or never turned up), POST /api/files/sweep deletes the objects and rows.
CREATE TABLE user_files (
  user_id    TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  file_id    TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, owner_id, file_id)
);
