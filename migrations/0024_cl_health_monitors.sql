-- Climbing Logbook's Better Stack monitors, from its infra/uptime.tf (docs/runbooks/health-and-engagement.md, step 5).
UPDATE products SET health_sources = '{"betterStack":{"monitors":[{"id":"5043104","name":"Climbing Logbook home page","url":"https://incidents.betterstack.com/team/t611911/monitors/5043104"},{"id":"5043105","name":"Climbing Logbook app","url":"https://incidents.betterstack.com/team/t611911/monitors/5043105"},{"id":"5043103","name":"Climbing Logbook beta","url":"https://incidents.betterstack.com/team/t611911/monitors/5043103"}]}}'
WHERE slug = 'cl';
