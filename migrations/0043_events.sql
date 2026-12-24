-- What has changed, for whoever watches the feed. Triggers write it, so a change can't be stored without its event.
-- Never names, addresses or message text. An id is never used twice, so a reader can ask for everything since one.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  type TEXT NOT NULL,
  product TEXT NOT NULL,
  part TEXT, version TEXT, detail TEXT, release_id TEXT
);
CREATE INDEX events_at ON events (at);

-- Why Google Play last couldn't be read, or null when it could.
ALTER TABLE play_versions ADD COLUMN read_error TEXT;
-- How a version's emails ended: sent, failed, or none when there was nobody to tell or nothing to say.
ALTER TABLE alpha_notices ADD COLUMN outcome TEXT;

CREATE TRIGGER events_release_waiting AFTER INSERT ON releases WHEN NEW.state = 'pending'
BEGIN
  INSERT INTO events (type, product, part, version, detail, release_id)
  VALUES ('release.waiting', NEW.product, NEW.repo, NEW.ref, NEW.environment, NEW.id);
END;
CREATE TRIGGER events_release_decided AFTER UPDATE OF state ON releases WHEN NEW.state <> OLD.state
BEGIN
  INSERT INTO events (type, product, part, version, detail, release_id)
  VALUES ('release.' || CASE NEW.state WHEN 'pending' THEN 'waiting' ELSE NEW.state END,
    NEW.product, NEW.repo, NEW.ref, NEW.environment, NEW.id);
END;

CREATE TRIGGER events_version_first AFTER INSERT ON deployed_versions
BEGIN
  INSERT INTO events (type, product, part, version, detail)
  VALUES ('version.live', NEW.product, NULLIF(NEW.part, ''), NEW.version,
    CASE NEW.environment WHEN 'beta' THEN 'pre-release' ELSE NEW.environment END);
END;
CREATE TRIGGER events_version_changed AFTER UPDATE OF version ON deployed_versions WHEN NEW.version <> OLD.version
BEGIN
  INSERT INTO events (type, product, part, version, detail)
  VALUES ('version.live', NEW.product, NULLIF(NEW.part, ''), NEW.version,
    CASE NEW.environment WHEN 'beta' THEN 'pre-release' ELSE NEW.environment END);
END;

CREATE TRIGGER events_health AFTER UPDATE OF status ON health_state WHEN NEW.status <> OLD.status
BEGIN
  INSERT INTO events (type, product, detail) VALUES ('health.changed', NEW.product, NEW.status);
END;

CREATE TRIGGER events_play_alpha AFTER UPDATE OF alpha_published ON play_versions
WHEN NEW.alpha_published IS NOT NULL AND NEW.alpha_published IS NOT OLD.alpha_published
BEGIN
  INSERT INTO events (type, product, part, version, detail)
  VALUES ('play.published', NEW.product, NEW.part, NEW.alpha_published, 'alpha');
END;
CREATE TRIGGER events_play_production AFTER UPDATE OF production_published ON play_versions
WHEN NEW.production_published IS NOT NULL AND NEW.production_published IS NOT OLD.production_published
BEGIN
  INSERT INTO events (type, product, part, version, detail)
  VALUES ('play.published', NEW.product, NEW.part, NEW.production_published, 'production');
END;
CREATE TRIGGER events_play_rejected AFTER UPDATE OF alpha_rejected ON play_versions
WHEN NEW.alpha_rejected IS NOT NULL AND NEW.alpha_rejected IS NOT OLD.alpha_rejected
BEGIN
  INSERT INTO events (type, product, part, version, detail)
  VALUES ('play.rejected', NEW.product, NEW.part, NEW.alpha_rejected, 'alpha');
END;
CREATE TRIGGER events_play_read AFTER UPDATE OF read_error ON play_versions WHEN NEW.read_error IS NOT OLD.read_error
BEGIN
  INSERT INTO events (type, product, part, detail)
  VALUES (CASE WHEN NEW.read_error IS NULL THEN 'play.read-recovered' ELSE 'play.read-failed' END,
    NEW.product, NEW.part, NEW.read_error);
END;

CREATE TRIGGER events_testers AFTER UPDATE OF outcome ON alpha_notices
WHEN NEW.outcome IN ('sent', 'failed') AND NEW.outcome IS NOT OLD.outcome
BEGIN
  INSERT INTO events (type, product, part, version)
  VALUES (CASE NEW.outcome WHEN 'sent' THEN 'testers.emailed' ELSE 'testers.email-failed' END,
    NEW.product, NEW.part, NEW.version);
END;
