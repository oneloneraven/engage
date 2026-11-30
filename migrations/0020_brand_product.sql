-- The One Lone Raven brand website's releases wait in a product of their own. It takes no feedback or mail, as Core Suite doesn't.
INSERT INTO products (
  slug, name, domains, issue_repo, site_repo, site_dispatch_event,
  discord_secret, email_domain, email_aliases, context_schema, account_secret, thanks_url,
  testimonials_enabled, colour, route
) VALUES (
  'brand', 'One Lone Raven', '[]', 'oneloneraven/oneloneraven-website', NULL, NULL,
  'DISCORD_WEBHOOK_BRAND', 'brand.invalid', '["hello"]', '{}', 'ACCOUNT_SECRET_BRAND', 'https://brand.invalid/',
  0, NULL, 'brand'
);

INSERT INTO release_repos (repo, product, environments) VALUES
  ('oneloneraven/oneloneraven-website', 'brand', '["production","infra"]')
ON CONFLICT (repo) DO UPDATE SET environments = excluded.environments, product = excluded.product;
