-- How an approved release ended: live or failed, and when. Null until its run finishes, and for releases from before this.
ALTER TABLE releases ADD COLUMN outcome TEXT CHECK (outcome IN ('live', 'failed'));
ALTER TABLE releases ADD COLUMN ended_at TEXT;
-- When the owner said a failed release no longer needs them.
ALTER TABLE releases ADD COLUMN dismissed_at TEXT;
