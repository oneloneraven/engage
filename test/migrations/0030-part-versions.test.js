import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const files = readdirSync(MIGRATIONS)
  .filter(name => name.endsWith(".sql"))
  .sort();
const read = (/** @type {string} */ name) => readFileSync(new URL(name, MIGRATIONS), "utf8");
const NAME = "0030_part_versions_and_promote.sql";

function before() {
  const db = new DatabaseSync(":memory:");
  for (const name of files.filter(name => name < NAME)) db.exec(read(name));
  const insert = db.prepare(
    "INSERT INTO deployed_versions (product, environment, version, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)",
  );
  insert.run("cl", "production", "v1.14.0", "2026-11-01T00:00:00.000Z", "2026-11-25T00:00:00.000Z");
  insert.run("cl", "beta", "v1.15.0", "2026-11-16T00:00:00.000Z", "2026-11-25T00:00:00.000Z");
  return db;
}

test("existing versions are copied with the empty part", () => {
  const db = before();
  db.exec(read(NAME));
  expect(
    db
      .prepare(
        "SELECT product, part, environment, version, first_seen, last_seen FROM deployed_versions ORDER BY environment",
      )
      .all(),
  ).toEqual(
    [
      {
        product: "cl",
        part: "",
        environment: "production",
        version: "v1.14.0",
        first_seen: "2026-11-01T00:00:00.000Z",
        last_seen: "2026-11-25T00:00:00.000Z",
      },
      {
        product: "cl",
        part: "",
        environment: "beta",
        version: "v1.15.0",
        first_seen: "2026-11-16T00:00:00.000Z",
        last_seen: "2026-11-25T00:00:00.000Z",
      },
    ].sort((a, b) => a.environment.localeCompare(b.environment)),
  );
});

test("a product can then hold the same environment for different parts, but not twice for one", () => {
  const db = before();
  db.exec(read(NAME));
  const insert = db.prepare(
    "INSERT INTO deployed_versions (product, part, environment, version, first_seen, last_seen) VALUES ('cl', ?, 'beta', 'v2', 'a', 'b')",
  );
  insert.run("app");
  expect(() => insert.run("app")).toThrow();
  expect(() => insert.run("")).toThrow();
});

test("releases gain a nullable promote tag and Deaftly's app part gains its release source, other parts untouched", () => {
  const db = before();
  const parts = () => JSON.parse(String(db.prepare("SELECT parts FROM products WHERE slug = 'deaftly'").get()?.parts));
  const beforeParts = parts();
  db.exec(read(NAME));
  expect(
    db
      .prepare("PRAGMA table_info(releases)")
      .all()
      .map(column => column.name),
  ).toContain("promote_tag");
  const after = parts();
  expect(after.find(part => part.id === "app").versions).toEqual({
    source: "github-releases",
    repo: "oneloneraven/deaftly",
  });
  expect(after.map(part => part.id)).toEqual(beforeParts.map(part => part.id));
  expect(after.find(part => part.id === "website")).toEqual(beforeParts.find(part => part.id === "website"));
  expect({ ...after.find(part => part.id === "app"), versions: undefined }).toEqual({
    ...beforeParts.find(part => part.id === "app"),
    versions: undefined,
  });
});

test("a Promote can be claimed once per repository and tag", () => {
  const db = before();
  db.exec(read(NAME));
  const claim = db.prepare("INSERT INTO promote_requests (repo, tag, requested_at) VALUES (?, ?, 'now')");
  claim.run("oneloneraven/deaftly", "v1.2.3");
  claim.run("oneloneraven/deaftly", "v1.2.4");
  expect(() => claim.run("oneloneraven/deaftly", "v1.2.3")).toThrow();
});
