-- Each product Worker's production requests per UTC day, from its Analytics Engine dataset (engage#254). Counts and a
-- latency only: no personal data; kept indefinitely, because Analytics Engine keeps about three months.
CREATE TABLE request_snapshots (
  product TEXT NOT NULL REFERENCES products(slug),
  dataset TEXT NOT NULL,
  day TEXT NOT NULL,
  requests INTEGER NOT NULL CHECK (requests >= 0),
  server_errors INTEGER NOT NULL CHECK (server_errors >= 0),
  p95_ms REAL,
  PRIMARY KEY (product, dataset, day)
);

-- Which datasets hold each product's request metrics. Climbing Logbook joins once it adopts the shared modules.
UPDATE products SET health_sources = json_set(health_sources, '$.requests', json('[{"dataset":"engage_requests","name":"Engage"},{"dataset":"guardian_requests","name":"Guardian"},{"dataset":"coraxia_requests","name":"Coraxia"}]')) WHERE slug = 'core';
UPDATE products SET health_sources = json_set(health_sources, '$.requests', json('[{"dataset":"deaftly_requests","name":"Deaftly website"}]')) WHERE slug = 'deaftly';
UPDATE products SET health_sources = json_set(health_sources, '$.requests', json('[{"dataset":"oneloneraven_website_requests","name":"One Lone Raven website"}]')) WHERE slug = 'brand';
UPDATE products SET health_sources = json_set(health_sources, '$.requests', json('[{"dataset":"beyond_borders_requests","name":"Beyond Borders"}]')) WHERE slug = 'beyond-borders';
