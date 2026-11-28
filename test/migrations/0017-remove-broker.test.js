import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const files = readdirSync(MIGRATIONS)
  .filter(name => name.endsWith(".sql"))
  .sort();
const read = (/** @type {string} */ name) => readFileSync(new URL(name, MIGRATIONS), "utf8");

/** A database as it was before 0017, with a release that went out and one still waiting. */
function before() {
  const db = new DatabaseSync(":memory:");
  for (const name of files.filter(name => name < "0017")) db.exec(read(name));
  const insert = db.prepare(
    `INSERT INTO releases (id, repo, product, environment, sha, run_id, callback_url, installation_id, state, created_at, decided_at, decided_by, spent_at)
     VALUES (?, 'oneloneraven/climbing-logbook', 'cl', 'production', ?, ?, 'https://api.github.com/x', 7, ?, '2026-11-20T10:00:00.000Z', ?, 'owner', ?)`,
  );
  insert.run("went-out", "aaa", 1, "spent", "2026-11-20T11:00:00.000Z", "2026-11-20T11:05:00.000Z");
  insert.run("approved", "bbb", 2, "approved", "2026-11-21T11:00:00.000Z", null);
  insert.run("waiting", "ccc", 3, "pending", null, null);
  return db;
}

const state = (/** @type {DatabaseSync} */ db, /** @type {string} */ id) =>
  db.prepare("SELECT state FROM releases WHERE id = ?").get(id)?.state;
const columns = (/** @type {DatabaseSync} */ db, /** @type {string} */ table) =>
  db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map(column => column.name);

test("the migration exists", () => {
  expect(files).toContain("0017_remove_broker.sql");
});

test("neither column the migration drops is indexed", () => {
  const db = before();
  for (const [table, column] of [
    ["releases", "spent_at"],
    ["release_repos", "token_policy"],
  ]) {
    for (const { name } of db.prepare(`PRAGMA index_list(${table})`).all()) {
      const indexed = db
        .prepare(`PRAGMA index_info(${name})`)
        .all()
        .map(info => info.name);
      expect(indexed).not.toContain(column);
    }
  }
});

test("a release that went out before still lists as approved", () => {
  const db = before();
  expect(state(db, "went-out")).toBe("spent");
  db.exec(read("0017_remove_broker.sql"));
  expect(state(db, "went-out")).toBe("approved");
  expect(db.prepare("SELECT decided_at, decided_by, sha FROM releases WHERE id = 'went-out'").get()).toEqual({
    decided_at: "2026-11-20T11:00:00.000Z",
    decided_by: "owner",
    sha: "aaa",
  });
  expect(state(db, "approved")).toBe("approved");
  expect(state(db, "waiting")).toBe("pending");
  expect(db.prepare("SELECT COUNT(*) AS n FROM releases WHERE state = 'spent'").get()?.n).toBe(0);
});

test("the spent time and the token policy are gone, and nothing else is", () => {
  const db = before();
  const releasesBefore = columns(db, "releases");
  const reposBefore = columns(db, "release_repos");
  const repos = db.prepare("SELECT repo, product, environments FROM release_repos ORDER BY repo").all();
  db.exec(read("0017_remove_broker.sql"));
  expect(columns(db, "releases")).toEqual(releasesBefore.filter(name => name !== "spent_at"));
  expect(columns(db, "release_repos")).toEqual(reposBefore.filter(name => name !== "token_policy"));
  expect(db.prepare("SELECT repo, product, environments FROM release_repos ORDER BY repo").all()).toEqual(repos);
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'releases' AND name LIKE 'releases_%'")
    .all()
    .map(index => index.name);
  expect(indexes.sort()).toEqual(["releases_pending", "releases_state"]);
});

test("a waiting release is still de-duplicated after the migration", () => {
  const db = before();
  db.exec(read("0017_remove_broker.sql"));
  expect(() =>
    db
      .prepare(
        `INSERT INTO releases (id, repo, product, environment, sha, run_id, callback_url, installation_id, state, created_at)
         VALUES ('again', 'oneloneraven/climbing-logbook', 'cl', 'production', 'ddd', 3, 'x', 7, 'pending', '2026-11-22T00:00:00.000Z')`,
      )
      .run(),
  ).toThrow();
});
