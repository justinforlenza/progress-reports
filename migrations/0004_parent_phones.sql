-- A parent now has an email, a phone number, or both. SQLite can't drop NOT NULL in place, so the
-- table is rebuilt (nothing references it).
CREATE TABLE parents_new (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  name        TEXT,
  email       TEXT,
  phone       TEXT,                     -- 10 digits, no punctuation
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
INSERT INTO parents_new (id, student_id, name, email) SELECT id, student_id, name, email FROM parents;
DROP TABLE parents;
ALTER TABLE parents_new RENAME TO parents;

-- What already went out for a report, so a retry after a partial failure only sends the rest.
CREATE TABLE deliveries (
  batch_id    INTEGER NOT NULL,
  student_id  INTEGER NOT NULL,
  recipient   TEXT NOT NULL,            -- 'email', or the phone number that was texted
  sent_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (batch_id, student_id, recipient),
  FOREIGN KEY (batch_id, student_id) REFERENCES reports(batch_id, student_id)
);
