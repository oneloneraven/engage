-- A phone keeps its own connection and proves who it is with a key. Only the key's SHA-256 hash is kept.
ALTER TABLE devices ADD COLUMN key_hash TEXT CHECK (type <> 'phone' OR key_hash IS NOT NULL);
CREATE UNIQUE INDEX devices_key_hash ON devices (key_hash);
