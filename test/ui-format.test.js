import { expect, test } from "vitest";
import {
  agoText,
  betaText,
  cellWord,
  changeText,
  checksFailing,
  guardianStatus,
  healthTone,
  healthWord,
  monitorTone,
  splitText,
} from "../src/ui/format.js";

test("the split says who needs you, most first", () => {
  expect(
    splitText([
      { name: "Deaftly", needs: 1 },
      { name: "Climbing Logbook", needs: 3 },
      { name: "Beyond Borders", needs: 0 },
    ]),
  ).toBe("Climbing Logbook 3 · Deaftly 1");
  expect(splitText([{ name: "Deaftly", needs: 0 }])).toBe("Nothing waiting");
  expect(splitText([])).toBe("Nothing waiting");
});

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

test("the change on last month", () => {
  expect(changeText(12)).toBe("Up 12% on last month");
  expect(changeText(-4)).toBe("Down 4% on last month");
  expect(changeText(0)).toBe("Same as last month");
  expect(changeText(null)).toBe("");
});

test("the beta badge says how far ahead beta is", () => {
  const now = Date.parse("2026-11-25T12:00:00Z");
  expect(betaText({ version: "v1.15.0", since: "2026-11-22T11:00:00Z" }, now)).toBe(
    "Beta v1.15.0, 3 days ahead of production",
  );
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
  [{ connected: false, failing: 0, total: 0 }, "Guardian not connected", "Not connected", "muted"],
  [{ connected: true, failing: 0, total: 3 }, "All 3 repositories passing", "All passing", ""],
  [{ connected: true, failing: 0, total: 1 }, "1 repository passing", "All passing", ""],
  [{ connected: true, failing: 2, total: 3 }, "2 repositories failing", "2 failing", "danger"],
  [{ connected: true, failing: 1, total: 3 }, "1 repository failing", "1 failing", "danger"],
  [{ connected: true, failing: 0, total: 0 }, "No Guardian results yet", "No results", "muted"],
])("Guardian's status line for %j says it in words", (guardian, text, short, tone) => {
  expect(guardianStatus(guardian)).toEqual({ text, short, tone });
});
