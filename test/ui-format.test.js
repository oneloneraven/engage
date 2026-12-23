import { expect, test } from "vitest";
import {
  agoText,
  betaText,
  cellWord,
  checksFailing,
  guardianStatus,
  healthTone,
  healthWord,
  monitorTone,
  requestText,
  todayText,
  usageChange,
  usageText,
} from "../src/ui/format.js";

test("how long ago, in the largest whole unit", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  expect(agoText("2026-12-02T11:59:40Z", now)).toBe("just now");
  expect(agoText("2026-12-02T11:56:00Z", now)).toBe("4 minutes ago");
  expect(agoText("2026-11-29T12:00:00Z", now)).toBe("3 days ago");
});

test("health words", () => {
  expect(["healthy", "degraded", "failing", "unmonitored", "unknown", "odd"].map(healthWord)).toEqual([
    "Healthy",
    "Degraded",
    "Failing",
    "Not monitored",
    "Unknown",
    "Unknown",
  ]);
});

test("the beta badge says how far ahead beta is", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  const beta = { version: "v1.15.0", since: "2026-11-22T11:00:00Z", production: "v1.14.0", releases: 7 };
  expect(betaText(beta, now)).toBe("Beta v1.15.0, 7 releases, 3 days ahead of production");
  expect(betaText({ ...beta, releases: 1 }, now)).toBe("Beta v1.15.0, 1 release, 3 days ahead of production");
  expect(betaText({ ...beta, releases: null }, now)).toBe("Beta v1.15.0, 3 days ahead of production");
  expect(betaText({ ...beta, production: null }, now)).toBe("Beta v1.15.0, first seen 3 days ago");
});

test("cells and failing checks are named in words", () => {
  expect(cellWord("n/a")).toBe("Doesn't apply");
  expect(cellWord("fail")).toBe("Fail");
  expect(cellWord("other")).toBe("Unknown");
  expect(checksFailing(1)).toBe("1 check failing");
  expect(checksFailing(3)).toBe("3 checks failing");
});

test("a health status and a monitor status each pick the colour of their dot", () => {
  expect(["healthy", "degraded", "failing", "unmonitored", "unknown", "odd"].map(healthTone)).toEqual([
    "",
    "attention",
    "danger",
    "muted",
    "muted",
    "muted",
  ]);
  expect(["up", "recovering", "incident", "down", "paused", "pending", "odd"].map(monitorTone)).toEqual([
    "",
    "attention",
    "attention",
    "danger",
    "muted",
    "muted",
    "muted",
  ]);
});

test.each([
  [{ connected: false, failing: 0, total: 0, stale: false }, "Guardian not connected", "Not connected", "muted"],
  [{ connected: true, failing: 0, total: 3, stale: false }, "All 3 repositories passing", "All passing", ""],
  [{ connected: true, failing: 0, total: 1, stale: false }, "1 repository passing", "All passing", ""],
  [{ connected: true, failing: 2, total: 3, stale: false }, "2 repositories failing", "2 failing", "danger"],
  [{ connected: true, failing: 1, total: 3, stale: false }, "1 repository failing", "1 failing", "danger"],
  [{ connected: true, failing: 0, total: 0, stale: false }, "No Guardian results yet", "No results", "muted"],
  [{ connected: true, failing: 0, total: 3, stale: true }, "Guardian results out of date", "Out of date", "attention"],
  [
    { connected: true, failing: 2, total: 3, stale: true },
    "Guardian results out of date, 2 repositories failing",
    "Out of date",
    "danger",
  ],
])("Guardian's status line for %j says it in words", (guardian, text, short, tone) => {
  expect(guardianStatus(guardian)).toEqual({ text, short, tone });
});

test("usage has its unit and its change on the 30 days before", () => {
  expect(usageText("visits", 1420)).toBe("1,420 visits");
  expect(usageText("downloads", 1)).toBe("1 download");
  expect(usageText("something-else", 7)).toBe("7");
  expect(usageChange(40)).toBe("▲ 40% on previous 30 days");
  expect(usageChange(-5)).toBe("▼ 5% on previous 30 days");
  expect(usageChange(0)).toBe("Same as previous 30 days");
  expect(usageChange(null)).toBe("");
});

test("request health shows whichever figures there are", () => {
  expect(requestText({ errorRate: 0.001, p95Ms: 210 })).toBe("p95 210 ms · 0.1% errors");
  expect(requestText({ errorRate: 0, p95Ms: null })).toBe("0.0% errors");
  expect(requestText({ errorRate: null, p95Ms: null })).toBe("");
});

test.each([
  [{ today: 1204, current: true }, "1,204 so far today"],
  [{ today: 0, current: true }, "0 so far today"],
  [{ today: null, current: true }, "Up to date today"],
  [{ today: null, current: false }, "Up to yesterday"],
])("todayText(%o) is %s", (metric, text) => {
  expect(todayText(metric)).toBe(text);
});
