import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const OWN_FILE = /https:\/\/github\.com\/oneloneraven\/engage\/(?:blob|tree)\/(?:main|HEAD)\/([\w./-]+)/g;

/** @param {string} text */
const missing = text => [...text.matchAll(OWN_FILE)].map(([, path]) => path).filter(path => !existsSync(path));

test("a link to a path that isn't in the repository is caught", () => {
  const to = (/** @type {string} */ path) => `"https://github.com/oneloneraven/engage/blob/main/${path}"`;
  expect(missing(`${to("docs/no-such-folder")} ${to("docs/ui.md")}`)).toEqual(["docs/no-such-folder"]);
});

test("every link in the source to a file in this repository leads to one that exists", () => {
  const broken = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter(file => file.endsWith(".js"))
    .flatMap(file => missing(readFileSync(join("src", file), "utf8")).map(path => `${file}: ${path}`));
  expect(broken).toEqual([]);
});
