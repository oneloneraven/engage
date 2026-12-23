-- Renamed on 2026-12-23. Usage before then stays under the old name, so the product's figures start again from the rename.
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare.workers', json('["climbing-logbook-production","climbing-logbook-beta"]')) WHERE slug = 'cl';
