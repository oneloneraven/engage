-- Where in Guardian each failing or unknown result is fixed, and where an exception for it is added. Paths only: the
-- address in front of them comes from configuration. Null until Guardian next answers.
ALTER TABLE guardian_results ADD COLUMN fix_kind TEXT;
ALTER TABLE guardian_results ADD COLUMN fix_path TEXT;
ALTER TABLE guardian_results ADD COLUMN exception_path TEXT;
