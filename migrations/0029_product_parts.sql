-- A product's parts (engage#260): each names the monitors, usage figures and repositories that are its own, so Home can
-- show a row per part. A product without parts keeps its single row.
ALTER TABLE products ADD COLUMN parts TEXT NOT NULL DEFAULT '[]';

UPDATE products SET parts = '[{"id":"engage","name":"Engage","monitors":["Engage"],"metrics":[],"repos":["oneloneraven/engage"]},{"id":"guardian","name":"Guardian","monitors":["Guardian"],"metrics":[],"repos":["oneloneraven/guardian"]},{"id":"coraxia","name":"Coraxia","monitors":["Coraxia"],"metrics":[],"repos":["oneloneraven/coraxia"]}]'
WHERE slug = 'core';

UPDATE products SET parts = '[{"id":"app","name":"App","monitors":[],"metrics":["site-downloads","downloads"],"repos":["oneloneraven/deaftly"]},{"id":"website","name":"Website","monitors":["Deaftly website"],"metrics":["visits"],"repos":["oneloneraven/deaftly-website"]}]'
WHERE slug = 'deaftly';
