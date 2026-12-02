-- The brand website's Better Stack monitor, declared in oneloneraven-website's infra/uptime.tf.
UPDATE products SET health_sources = '{"betterStack":{"monitors":[{"id":"5343280","name":"One Lone Raven website","url":"https://incidents.betterstack.com/team/t611911/monitors/5343280"}]}}' WHERE slug = 'brand';
