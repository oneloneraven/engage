import { existsSync, readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";

const ROOT = new URL("../../", import.meta.url);
const MIGRATIONS = new URL("migrations/", ROOT);
const PUBLIC = new URL("public/", ROOT);

function icons() {
  const db = new DatabaseSync(":memory:");
  for (const name of readdirSync(MIGRATIONS)
    .filter(name => name.endsWith(".sql"))
    .sort())
    db.exec(readFileSync(new URL(name, MIGRATIONS), "utf8"));
  return db
    .prepare("SELECT icon FROM products")
    .all()
    .map(row => String(row.icon));
}

test("every product's icon is a file the app serves", () => {
  for (const icon of icons()) {
    expect(icon).toMatch(/^\/products\/[a-z-]+\.(svg|png)$/);
    expect(existsSync(new URL(`.${icon}`, PUBLIC)), icon).toBe(true);
  }
});

test("no SVG icon carries a script, a handler or a reference to anywhere else", () => {
  for (const icon of icons().filter(path => path.endsWith(".svg"))) {
    const svg = readFileSync(new URL(`.${icon}`, PUBLIC), "utf8");
    expect(svg, icon).not.toMatch(/<script|<foreignObject|<!ENTITY|<image|@import|\son[a-z]+\s*=/i);
    expect(svg, icon).not.toMatch(/(href\s*=\s*["']|url\(\s*["']?)(?!#)/i);
  }
});
