-- Engage no longer checks repositories itself: it keeps the last copy of what Guardian reports, refreshed every five
-- minutes, and the outcome of the last attempt. Repository names, check results and reasons; no personal data.
DROP TABLE conformance_results;
DROP TABLE conformance_checks;
DROP TABLE conformance_runs;
CREATE TABLE guardian_results (
  target TEXT NOT NULL,
  check_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pass','fail','unknown','skipped')),
  reason TEXT NOT NULL DEFAULT '',
  link TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (target, check_id)
);
CREATE TABLE guardian_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  standard_version TEXT,
  refreshed_at TEXT,
  attempted_at TEXT NOT NULL,
  error TEXT
);
