-- What Engage has told its devices: a title, a product and a page, never names, addresses or message text.
-- An id is never used twice, so a phone that was out of reach can ask for everything since one.
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  path TEXT NOT NULL
);
CREATE INDEX notifications_at ON notifications (at);

CREATE TABLE notification_settings (
  kind TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
);
INSERT INTO notification_settings (kind) VALUES ('releases'), ('health'), ('messages'), ('testers');

-- Where notifications go. The endpoint and keys are what the browser gave Engage to reach it.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('browser', 'phone')),
  name TEXT NOT NULL,
  added_at TEXT NOT NULL,
  reached_at TEXT,
  endpoint TEXT UNIQUE,
  p256dh TEXT,
  auth TEXT,
  CHECK (type <> 'browser' OR (endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL))
);

-- 1 from when a product is reported as down until it's reported as healthy again.
ALTER TABLE health_state ADD COLUMN reported_down INTEGER NOT NULL DEFAULT 0;
