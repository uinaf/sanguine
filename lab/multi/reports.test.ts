import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { openProfiles } from "./access.ts";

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
});
