-- What Google Play last said about a part's closed test and production: the newest version in each state.
CREATE TABLE play_versions (
  product TEXT NOT NULL REFERENCES products(slug),
  part TEXT NOT NULL,
  alpha_published TEXT,
  alpha_review TEXT,
  alpha_rejected TEXT,
  production_published TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (product, part)
);
UPDATE products SET parts = (
  SELECT json_group_array(
    CASE WHEN json_extract(value, '$.id') = 'app'
      THEN json_set(value, '$.versions.play', 'com.oneloneraven.deaftly')
      ELSE json(value) END)
  FROM json_each(products.parts))
WHERE slug = 'deaftly';
