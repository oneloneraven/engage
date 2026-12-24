-- What the testers of a part have been told about each version: when Google Play put it in the closed test, when its
-- emails were finished with, and when the owner was told Google had rejected it.
CREATE TABLE alpha_notices (
  product TEXT NOT NULL REFERENCES products(slug),
  part TEXT NOT NULL,
  version TEXT NOT NULL,
  live_at TEXT, finished_at TEXT, rejected_at TEXT,
  PRIMARY KEY (product, part, version)
);
-- The version testers already have when this arrives isn't news to them.
INSERT INTO alpha_notices (product, part, version, live_at, finished_at)
SELECT product, part, alpha_published, checked_at, checked_at FROM play_versions WHERE alpha_published IS NOT NULL;
-- The last version a tester was emailed about, so nobody is told about one twice.
ALTER TABLE testers ADD COLUMN told_version TEXT;
