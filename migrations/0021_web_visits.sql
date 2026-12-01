-- Website visits from Cloudflare Web Analytics for each product with a site (design §8). Site tags are public: every
-- page that loads the beacon carries one. Only Climbing Logbook excludes EU visitors at the edge (its ADR-0015), so
-- only its label says so. Better Stack monitor ids follow once known (the vault's health-and-engagement runbook).
UPDATE products SET engagement = '[{"source":"cl-usage","metric":"active-users","label":"People who logged a climb in the last 30 days","url":"https://admin.climbinglogbook.com/-/api/admin/usage","field":"activeUsers","primary":true},{"source":"web-visits","metric":"visits","label":"Website visits in the last 30 days, excluding EU visitors","siteTag":"55e594e26a59412d932ffb2a90693099"}]'
WHERE slug = 'cl';

UPDATE products SET engagement = '[{"source":"github-downloads","metric":"downloads","label":"Android downloads in the last 30 days","repo":"oneloneraven/deaftly","assetPattern":"\\.apk$","primary":true},{"source":"web-visits","metric":"visits","label":"Website visits in the last 30 days","siteTag":"3e3c07946d22447ebbb71a4672c26f20"}]'
WHERE slug = 'deaftly';

UPDATE products SET engagement = '[{"source":"web-visits","metric":"visits","label":"Website visits in the last 30 days","siteTag":"911546496efc4270bf87b943bacbd8f7","primary":true}]'
WHERE slug = 'beyond-borders';

UPDATE products SET engagement = '[{"source":"web-visits","metric":"visits","label":"Website visits in the last 30 days","siteTag":"79ba9b8ce2024261a52f5a1de06c174a","primary":true}]'
WHERE slug = 'brand';
