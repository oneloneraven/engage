import { expect, test } from "vitest";
import { pagesFor } from "../src/ui/products/pages.js";

const ALL = { hasInbox: true, hasUsage: true, hasRepositories: true };
const EVERY = ["Overview", "Inbox", "Releases", "Health", "Usage", "Repositories"];
const mount = () => ({ update() {}, destroy() {} });
const titles = (/** @type {{ title: string }[]} */ pages) => pages.map(page => page.title);

test("a product with no pages of its own has only the pages every product can have", () => {
  expect(titles(pagesFor("deaftly", {}, ALL))).toEqual(EVERY);
  expect(
    titles(pagesFor("deaftly", { "climbing-logbook": [{ path: "climbs", title: "Climbs", mount }] }, ALL)),
  ).toEqual(EVERY);
});

test("a product's own pages come before Repositories, in the order registered", () => {
  const registry = {
    "climbing-logbook": [
      { path: "climbs", title: "Climbs", mount },
      { path: "places", title: "Places", mount },
    ],
  };
  const pages = pagesFor("climbing-logbook", registry, ALL);
  expect(titles(pages)).toEqual([
    "Overview",
    "Inbox",
    "Releases",
    "Health",
    "Usage",
    "Climbs",
    "Places",
    "Repositories",
  ]);
  expect(pages.at(-3)).toEqual({ id: "climbs", title: "Climbs", mount });
});

test("an own page can't take another page's place, repeat another, or have a path that isn't a plain segment", () => {
  const registry = {
    "climbing-logbook": [
      { path: "inbox", title: "My inbox", mount },
      { path: "", title: "My overview", mount },
      { path: "repositories", title: "My repositories", mount },
      { path: "climbs", title: "Climbs", mount },
      { path: "climbs", title: "Climbs again", mount },
      { path: "a/b", title: "Nested", mount },
      { path: "Upper", title: "Upper", mount },
    ],
  };
  const pages = pagesFor("climbing-logbook", registry, ALL);
  expect(titles(pages)).toEqual(["Overview", "Inbox", "Releases", "Health", "Usage", "Climbs", "Repositories"]);
  expect(pages.find(page => page.id === "inbox")?.mount).toBeUndefined();
});

test("a route that's an Object property name isn't a product", () => {
  expect(titles(pagesFor("constructor", {}, ALL))).toEqual(EVERY);
});

test("a product has only the pages it can use", () => {
  expect(titles(pagesFor("core", {}, {}))).toEqual(["Overview", "Releases", "Health"]);
  expect(titles(pagesFor("core", {}, { hasRepositories: true }))).toEqual([
    "Overview",
    "Releases",
    "Health",
    "Repositories",
  ]);
});
