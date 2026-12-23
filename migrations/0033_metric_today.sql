-- Today's reading so far per product and metric, replaced hourly. The finished day still goes to metric_snapshots.
CREATE TABLE metric_today (
  product TEXT NOT NULL REFERENCES products(slug),
  metric TEXT NOT NULL,
  day TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value >= 0),
  read_at TEXT NOT NULL,
  PRIMARY KEY (product, metric)
);
