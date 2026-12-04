-- migrations/0003_queued_at.sql
-- Set by the Send button; the every-minute cron sends queued reports one at a time.
ALTER TABLE reports ADD COLUMN queued_at TEXT;
