-- The share of each day's requests that came from signed-in users, null for days whose data points don't record it.
ALTER TABLE request_snapshots ADD COLUMN user_requests INTEGER CHECK (user_requests >= 0);
ALTER TABLE request_snapshots ADD COLUMN user_errors INTEGER CHECK (user_errors >= 0);
ALTER TABLE request_snapshots ADD COLUMN user_p95_ms REAL;

-- Web Analytics is sampled and counts bots that run scripts. It has counted EU visitors since climbing-logbook#1784.
UPDATE products SET engagement = replace(replace(engagement,
  'Website visits in the last 30 days, excluding EU visitors', 'Website visits in the last 30 days'),
  'Website visits in the last 30 days', 'Website visits in the last 30 days, a rough estimate');
