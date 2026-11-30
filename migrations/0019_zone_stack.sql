-- The zone stack holds oneloneraven.com's shared baseline. It has no Worker, so only its infra runs wait for approval.
INSERT INTO release_repos (repo, product, environments) VALUES
  ('oneloneraven/oneloneraven-zone', 'core', '["infra"]')
ON CONFLICT (repo) DO UPDATE SET environments = excluded.environments, product = excluded.product;
