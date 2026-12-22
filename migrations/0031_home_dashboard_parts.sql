-- Every product has at least one part, so Home can lay them all out alike.
ALTER TABLE products ADD COLUMN icon TEXT;

UPDATE products SET icon = '/products/cl.svg', parts = '[{"id":"web-app","name":"Web app","monitors":["Climbing Logbook home page","Climbing Logbook app","Climbing Logbook beta"],"metrics":["active-users","visits"],"repos":["oneloneraven/climbing-logbook"],"versions":{"source":"github-releases","repo":"oneloneraven/climbing-logbook","promote":true}}]'
WHERE slug = 'cl';

UPDATE products SET icon = '/products/deaftly.svg', parts = '[{"id":"app","name":"Android app","monitors":[],"metrics":["site-downloads","downloads"],"repos":["oneloneraven/deaftly"],"versions":{"source":"github-releases","repo":"oneloneraven/deaftly","betaAsset":".apk","promote":true}},{"id":"website","name":"Website","monitors":["Deaftly website"],"metrics":["visits"],"repos":["oneloneraven/deaftly-website"],"versions":{"source":"github-releases","repo":"oneloneraven/deaftly-website"},"requests":"deaftly_requests"}]'
WHERE slug = 'deaftly';

UPDATE products SET icon = '/products/core.svg', parts = '[{"id":"engage","name":"Engage","monitors":["Engage"],"metrics":[],"repos":["oneloneraven/engage"],"versions":{"source":"github-releases","repo":"oneloneraven/engage"},"requests":"engage_requests","internal":true},{"id":"guardian","name":"Guardian","monitors":["Guardian"],"metrics":[],"repos":["oneloneraven/guardian"],"versions":{"source":"github-releases","repo":"oneloneraven/guardian"},"requests":"guardian_requests","internal":true},{"id":"coraxia","name":"Coraxia","monitors":["Coraxia"],"metrics":[],"repos":["oneloneraven/coraxia"],"versions":{"source":"github-releases","repo":"oneloneraven/coraxia"},"requests":"coraxia_requests","internal":true}]'
WHERE slug = 'core';

UPDATE products SET icon = '/products/beyond-borders.png', parts = '[{"id":"website","name":"Website","monitors":["Beyond Borders"],"metrics":["visits"],"repos":["oneloneraven/beyond-borders"],"versions":{"source":"github-releases","repo":"oneloneraven/beyond-borders"},"requests":"beyond_borders_requests"}]'
WHERE slug = 'beyond-borders';

UPDATE products SET icon = '/products/brand.svg', parts = '[{"id":"website","name":"Website","monitors":["One Lone Raven website"],"metrics":["visits"],"repos":["oneloneraven/oneloneraven-website"],"versions":{"source":"github-releases","repo":"oneloneraven/oneloneraven-website","promote":true},"requests":"oneloneraven_website_requests"}]'
WHERE slug = 'brand';
