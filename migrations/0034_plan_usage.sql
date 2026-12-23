-- Workers and D1 usage over the last 30 days, replaced hourly: a row per figure for each product, and for the whole
-- account under '*', because the plan's allowance is shared. Counts and sizes only: no personal data.
CREATE TABLE plan_usage (
  scope TEXT NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value >= 0),
  read_at TEXT NOT NULL,
  PRIMARY KEY (scope, metric)
);

-- Which Workers and databases are each product's. Previews count towards the account's total only.
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare', json('{"workers":["climbing-logbook","climbing-logbook-beta"],"databases":["8f094438-520c-4a67-a685-aee3db6198ad"]}')) WHERE slug = 'cl';
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare', json('{"workers":["engage-production","guardian-production","coraxia-production"],"databases":["a3d02bed-6fe3-4bec-9aa7-cd61b201dc53","bdaeb3d5-53e9-4fe4-9a0e-7d6c8aee8b05","4490445a-8032-44ba-a45b-628b50dafe62"]}')) WHERE slug = 'core';
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare', json('{"workers":["deaftly-website-production"]}')) WHERE slug = 'deaftly';
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare', json('{"workers":["oneloneraven-website-production","oneloneraven-website-beta"]}')) WHERE slug = 'brand';
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare', json('{"workers":["beyond-borders-production"]}')) WHERE slug = 'beyond-borders';
