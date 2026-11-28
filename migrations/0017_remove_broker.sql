-- Deploy credentials now come from Coraxia, so a release that went out is simply approved, and Engage keeps no
-- spent time or token policy. Neither column is indexed, which D1 requires to drop one.
UPDATE releases SET state = 'approved' WHERE state = 'spent';
ALTER TABLE releases DROP COLUMN spent_at;
ALTER TABLE release_repos DROP COLUMN token_policy;
