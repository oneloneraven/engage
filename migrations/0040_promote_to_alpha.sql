-- The tag a waiting Promote to Alpha run sends to the closed test. Separate from promote_tag, so neither passes for the other.
ALTER TABLE releases ADD COLUMN alpha_tag TEXT;
UPDATE products SET parts = (
  SELECT json_group_array(
    CASE WHEN json_extract(value, '$.id') = 'app'
      THEN json_set(value, '$.versions.alpha', json('true'))
      ELSE json(value) END)
  FROM json_each(products.parts))
WHERE slug = 'deaftly';
