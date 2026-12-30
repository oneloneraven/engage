import { expect, test } from "vitest";
import { sharedFix } from "../src/ui/guardian-links.js";

const check = (/** @type {string | null} */ path, exceptionPath = `/?open=exception&for=${path}`) => ({
  fix: path === null ? null : { kind: "accept-record", path },
  exceptionPath,
});

test("a repository's only failing check speaks for it, exception included", () => {
  const only = check("/?open=record&target=engage");
  expect(sharedFix([only])).toBe(only);
  expect(sharedFix([check(null)])).toEqual(check(null));
});

test("several failing checks with one fix share it, without an exception for just one of them", () => {
  const path = "/?open=record&target=engage";
  expect(sharedFix([check(path, "/?a"), check(path, "/?b")])).toEqual({
    fix: { kind: "accept-record", path },
    exceptionPath: null,
  });
});

test("failing checks fixed in different places, or nowhere known, share nothing", () => {
  expect(sharedFix([check("/?a"), check("/?b")])).toBeNull();
  expect(sharedFix([check(null), check(null)])).toBeNull();
  expect(sharedFix([])).toBeNull();
});
