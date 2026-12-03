-- migrations/0001_init.sql
CREATE TABLE groups (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,            -- e.g. "Period 3"
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE students (
  id          INTEGER PRIMARY KEY,
  group_id    INTEGER NOT NULL REFERENCES groups(id),
  first_name  TEXT NOT NULL,
  last_name   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE parents (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  name        TEXT,
  email       TEXT NOT NULL
);

CREATE TABLE batches (
  id          INTEGER PRIMARY KEY,
  week_of     TEXT NOT NULL UNIQUE,     -- Monday's date, YYYY-MM-DD
  status      TEXT NOT NULL DEFAULT 'draft',  -- draft | sending | sent
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at     TEXT
);

CREATE TABLE group_notes (
  batch_id    INTEGER NOT NULL REFERENCES batches(id),
  group_id    INTEGER NOT NULL REFERENCES groups(id),
  note        TEXT,                     -- "This week we covered..."
  PRIMARY KEY (batch_id, group_id)
);

CREATE TABLE reports (
  batch_id    INTEGER NOT NULL REFERENCES batches(id),
  student_id  INTEGER NOT NULL REFERENCES students(id),
  days_present INTEGER,
  days_absent  INTEGER,
  days_tardy   INTEGER,
  grade       TEXT,                     -- free text: "B+", "88%", "B+ (88%)"
  anecdotal   TEXT,
  skip        INTEGER NOT NULL DEFAULT 0, -- leave this student out this week
  sent_at     TEXT,                     -- set per student after a successful send
  send_error  TEXT,
  PRIMARY KEY (batch_id, student_id)
);
