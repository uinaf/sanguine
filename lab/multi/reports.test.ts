import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { openProfiles, removedInk } from "./access.ts";
import { safeParse } from "valibot";
import { StrokeId, StrokeKey } from "./limits.ts";

test("every protocol stroke ID remains distinct when reported, removed and reopened", () => {
  using db = new DatabaseSync(":memory:");
  const profiles = openProfiles(db, 1234, Date.now);
  profiles.create();
  const reporter = String(db.prepare("SELECT writer FROM visitor").get()?.["writer"]);
  const ids = ["x", "x\0tail", "x%00tail", "👋".repeat(16), " %/ü\n"];

  for (const id of ids) {
    expect(profiles.report(reporter, "first", 1, id, "Ann")).toBe(true);
    expect(profiles.removeInk("first", id)).toBe(true);
  }

  const reopened = openProfiles(db, 1234, Date.now);
  expect(reopened.reports().map((row) => row["stroke"])).toEqual(ids);
  expect(removedInk(db)()).toEqual(new Set(ids));
  expect(reopened.hiddenInReplay("first")).toEqual(new Set(ids));

  for (const id of ids) {
    expect(safeParse(StrokeId, id).success).toBe(true);
    expect(safeParse(StrokeKey, encodeURIComponent(id)).success).toBe(true);
    expect(reopened.resolveReport(reporter, "first", 1, id)).toBe(true);
  }

  for (const invalid of ["", "👋".repeat(16) + "a", "\ud800"]) {
    expect(safeParse(StrokeId, invalid).success).toBe(false);
  }

  for (const invalid of ["%78", "%ff", "%", "x ".repeat(4), "a".repeat(65)]) {
    expect(safeParse(StrokeKey, invalid).success).toBe(false);
  }
});

test("reports from before review stay open until resolved and remain closed on reopen", () => {
  using db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE report (
    reporter TEXT NOT NULL, history TEXT NOT NULL, position INTEGER NOT NULL,
    stroke TEXT NOT NULL, author TEXT NOT NULL, UNIQUE(reporter, history, position, stroke)
  ) STRICT;
  INSERT INTO report VALUES ('Ann','first',1,'line','Ben'),('Ben','first',1,'line','Ben')`);
  const profiles = openProfiles(db, 1234, Date.now);
  expect(profiles.reports()).toHaveLength(2);
  expect(profiles.resolveReport("Ann", "first", 1, "line")).toBe(true);
  const reopened = openProfiles(db, 1234, Date.now);
  expect(reopened.reports()).toMatchObject([{ reporter: "Ben", reportedAt: null }]);
  expect(reopened.report("Ann", "first", 1, "line", "Ben")).toBe(true);
  expect(reopened.reports()).toHaveLength(1);
});

test("a repeated report keeps its first timestamp after restart", () => {
  using db = new DatabaseSync(":memory:");
  const profiles = openProfiles(db, 1234, () => 1000);
  profiles.create();
  const reporter = String(db.prepare("SELECT writer FROM visitor").get()?.["writer"]);
  expect(profiles.report(reporter, "one", 1, "stroke", "Ben")).toBe(true);
  const again = openProfiles(db, 1234, () => 9000);
  expect(again.report(reporter, "one", 1, "stroke", "Ben")).toBe(true);
  expect(again.reports()).toMatchObject([{ reportedAt: 1000 }]);
});

test("a full report queue still acknowledges repeats and keeps the other reports", () => {
  using db = new DatabaseSync(":memory:");
  const profiles = openProfiles(db, 1234, Date.now);
  const author = "Visitor-00000000";
  const stroke = "a".repeat(32);

  function visitor() {
    profiles.create();
    const row = db.prepare("SELECT writer FROM visitor ORDER BY rowid DESC LIMIT 1").get();

    return String(row?.["writer"]);
  }

  const first = visitor();

  for (let i = 0; i < 32; i++) {
    const reporter = i === 0 ? first : visitor();

    for (let position = 1; position <= 8; position++) {
      expect(profiles.report(reporter, "one", position, stroke, author)).toBe(true);
    }

    expect(profiles.report(reporter, "one", 9, stroke, author)).toBe(false);
  }

  expect(profiles.report(visitor(), "one", 1, stroke, author)).toBe(false);
  expect(profiles.report(first, "one", 1, stroke, author)).toBe(true);
  expect(profiles.reports()).toHaveLength(256);
  expect(profiles.hideFromReplay("one", stroke)).toBe(true);
  expect(profiles.hiddenInReplay("one").has(stroke)).toBe(true);
  expect(profiles.hiddenInReplay("two").has(stroke)).toBe(false);
  const fresh = visitor();
  expect(profiles.resolveReport(first, "two", 1, stroke)).toBe(false);
  expect(profiles.resolveReport(first, "one", 1, stroke)).toBe(true);
  expect(profiles.resolveReport(first, "one", 1, stroke)).toBe(false);
  expect(profiles.reports()).toHaveLength(255);
  expect(profiles.report(first, "one", 1, stroke, author)).toBe(true);
  expect(profiles.reports()).toHaveLength(255);
  expect(profiles.report(fresh, "one", 1, stroke, author)).toBe(true);
  expect(profiles.reports()).toHaveLength(256);
  expect(profiles.hiddenInReplay("one").has(stroke)).toBe(true);
});
