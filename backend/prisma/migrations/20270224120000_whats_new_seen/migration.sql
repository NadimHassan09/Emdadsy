-- "What's new" window (client 2026-12-26): the id of the last note this account closed.
-- NULL = none yet. Additive only.
ALTER TABLE users ADD COLUMN whats_new_seen TEXT;
