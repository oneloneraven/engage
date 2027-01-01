import { expect, test } from "vitest";
import {
  aheadText,
  agoText,
  cellWord,
  checksFailing,
  dayGroup,
  healthTone,
  healthWord,
  mailTime,
  monitorTone,
  requestText,
  senderName,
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

test("a pre-release says how far ahead it is", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  const beta = { version: "v1.15.0", since: "2026-11-22T11:00:00Z", production: "v1.14.0", releases: 7 };
  expect(aheadText(beta, now)).toBe("7 releases, 3 days ahead of production");
  expect(aheadText({ ...beta, releases: 1 }, now)).toBe("1 release, 3 days ahead of production");
  expect(aheadText({ ...beta, releases: null }, now)).toBe("3 days ahead of production");
  expect(aheadText({ ...beta, production: null }, now)).toBe("First seen 3 days ago");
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

test("messages are grouped and timed by UK date, not by hours passed", () => {
  const now = new Date("2026-07-02T00:30:00+01:00");
  expect(dayGroup("2026-07-01T23:10:00Z", now)).toBe("Today");
  expect(dayGroup("2026-07-01T22:50:00Z", now)).toBe("Yesterday");
  expect(dayGroup("2026-06-30T22:50:00Z", now)).toBe("Earlier");
  expect(dayGroup("2026-07-01T23:40:00Z", now)).toBe("Today");
  expect(mailTime("2026-07-01T23:10:00Z", now)).toBe("00:10");
  expect(mailTime("2026-07-01T09:04:00Z", now)).toBe("10:04");
  expect(mailTime("2026-06-29T09:04:00Z", now)).toBe("29 Jun");
  expect(mailTime("2025-12-29T09:04:00Z", now)).toBe("29 Dec 2025");
});

test("a message is from a name, or the address it came from", () => {
  expect(senderName({ contactName: "Sam", contactEmail: "sam@example.test" })).toBe("Sam");
  expect(senderName({ contactName: " ", contactEmail: "sam@example.test" })).toBe("sam@example.test");
  expect(senderName({ contactName: null, contactEmail: null })).toBe("No name given");
});
