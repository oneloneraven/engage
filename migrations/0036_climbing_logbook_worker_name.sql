-- Renamed on 2026-12-23. Cloudflare keeps earlier usage under the old name, and usage covers 30 days, so both stay listed.
UPDATE products SET health_sources = json_set(health_sources, '$.cloudflare.workers', json('["climbing-logbook-production","climbing-logbook","climbing-logbook-beta"]')) WHERE slug = 'cl';
