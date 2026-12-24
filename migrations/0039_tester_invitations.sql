-- When the owner added a tester to the store's list, when we emailed their invitation, and when someone on that list
-- left and has to be taken off it. A tester whose invitation failed is added but not invited.
ALTER TABLE testers ADD COLUMN added_at TEXT;
ALTER TABLE testers ADD COLUMN invited_at TEXT;
ALTER TABLE testers ADD COLUMN left_at TEXT;
-- Where an invited tester joins the test.
ALTER TABLE products ADD COLUMN testers_join_url TEXT;
UPDATE products SET testers_join_url = 'https://play.google.com/apps/testing/com.oneloneraven.deaftly' WHERE slug = 'deaftly';
