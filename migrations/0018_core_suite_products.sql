-- Core Suite (Engage, Coraxia and Guardian) and Beyond Borders are products so their releases have a hub to wait in.
-- Neither takes feedback or mail: no domains, no testimonials, and values that never match a real domain or secret.
INSERT INTO products (
  slug, name, domains, issue_repo, site_repo, site_dispatch_event,
  discord_secret, email_domain, email_aliases, context_schema, account_secret, thanks_url,
  testimonials_enabled, colour, route
) VALUES
  (
    'core', 'Core Suite', '[]', 'oneloneraven/engage', NULL, NULL,
    'DISCORD_WEBHOOK_CORE', 'core.invalid', '["hello"]', '{}', 'ACCOUNT_SECRET_CORE', 'https://core.invalid/',
    0, 'ember', 'core'
  ),
  (
    'beyond-borders', 'Beyond Borders', '[]', 'oneloneraven/beyond-borders', NULL, NULL,
    'DISCORD_WEBHOOK_BEYOND_BORDERS', 'beyond-borders.invalid', '["hello"]', '{}', 'ACCOUNT_SECRET_BEYOND_BORDERS',
    'https://beyond-borders.invalid/', 0, 'amber', 'beyond-borders'
  );

INSERT INTO release_repos (repo, product, environments) VALUES
  ('oneloneraven/engage', 'core', '["production","infra"]'),
  ('oneloneraven/coraxia', 'core', '["production","infra"]'),
  ('oneloneraven/guardian', 'core', '["production","infra"]'),
  ('oneloneraven/beyond-borders', 'beyond-borders', '["production","infra"]')
ON CONFLICT (repo) DO UPDATE SET environments = excluded.environments, product = excluded.product;
