-- Versions per part (engage#279): a part's beta and production come from its repository's GitHub Releases, so the
-- version table is keyed by part too. Product-level versions from health URLs keep the empty part.
CREATE TABLE deployed_versions_new (
  product TEXT NOT NULL REFERENCES products(slug),
  part TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL,
  version TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  PRIMARY KEY (product, part, environment)
);
INSERT INTO deployed_versions_new (product, part, environment, version, first_seen, last_seen)
  SELECT product, '', environment, version, first_seen, last_seen FROM deployed_versions;
DROP TABLE deployed_versions;
ALTER TABLE deployed_versions_new RENAME TO deployed_versions;

-- The tag a waiting Promote run releases, read from the run when Engage records the release.
ALTER TABLE releases ADD COLUMN promote_tag TEXT;

-- A Promote Engage has started for a tag, until GitHub's request for its run arrives: stops a second click dispatching again.
CREATE TABLE promote_requests (
  repo TEXT NOT NULL,
  tag TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  PRIMARY KEY (repo, tag)
);

UPDATE products SET parts = (
  SELECT json_group_array(
    CASE WHEN json_extract(value, '$.id') = 'app'
      THEN json_set(value, '$.versions', json('{"source":"github-releases","repo":"oneloneraven/deaftly"}'))
      ELSE json(value) END)
  FROM json_each(products.parts))
WHERE slug = 'deaftly';
