-- How far a part's beta is ahead of production (engage#297): when the first beta newer than it could reach testers, and
-- how many there are. Null for production and for versions read from a health URL.
ALTER TABLE deployed_versions ADD COLUMN ahead_since TEXT;
ALTER TABLE deployed_versions ADD COLUMN releases_ahead INTEGER;
