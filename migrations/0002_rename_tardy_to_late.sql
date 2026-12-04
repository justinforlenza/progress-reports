-- migrations/0002_rename_tardy_to_late.sql
ALTER TABLE reports RENAME COLUMN days_tardy TO days_late;
