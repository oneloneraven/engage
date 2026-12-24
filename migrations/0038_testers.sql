-- People who sign up to test a product before release, and the site page whose form takes them (null: no testers).
ALTER TABLE products ADD COLUMN testers_url TEXT;
UPDATE products SET testers_url = 'https://deaftly.com/alpha/' WHERE slug = 'deaftly';

CREATE TABLE testers (
  id TEXT PRIMARY KEY, product TEXT NOT NULL REFERENCES products(slug),
  google_email TEXT NOT NULL COLLATE NOCASE, contact_email TEXT COLLATE NOCASE,
  created_at TEXT NOT NULL, confirmed_at TEXT
);
-- An address can have several sign-ups until one is confirmed, so nobody can change someone else's.
CREATE UNIQUE INDEX testers_confirmed ON testers (product, google_email) WHERE confirmed_at IS NOT NULL;
