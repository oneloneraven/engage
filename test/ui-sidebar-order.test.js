import { expect, test } from "vitest";
import { inSidebarOrder } from "../src/ui/nav-order.js";

const slugs = (/** @type {string[]} */ given) =>
  inSidebarOrder(given.map(slug => ({ slug }))).map(product => product.slug);

test("the sidebar lists products in their fixed order", () => {
  expect(slugs(["cl", "deaftly", "core", "beyond-borders", "brand"])).toEqual([
    "core",
    "deaftly",
    "cl",
    "beyond-borders",
    "brand",
  ]);
});

test("a product with no fixed place comes after the others, in the order given", () => {
  expect(slugs(["zeta", "brand", "alpha", "core"])).toEqual(["core", "brand", "zeta", "alpha"]);
});
