-- A run's attempt tells a re-run from the run it repeats. Releases recorded before this have none.
ALTER TABLE releases ADD COLUMN run_attempt INTEGER;
