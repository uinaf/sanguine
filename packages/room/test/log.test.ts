import { expect, test } from "vite-plus/test";

import { bytesOf, created, entry } from "../../core/test/words.ts";
import { eachEntryBytes } from "../src/budget.ts";
import { newLog, type SavedEdits } from "../src/log.ts";

const digest = (text: string): Uint8Array => new TextEncoder().encode(text.repeat(32));

const named = (clientId: string, number: number, text: string) => ({
  ...{ clientId, number },
  digest: digest(text),
});

const saved: SavedEdits = new Map([
  ["A", new Map([[2, { position: 5, digest: digest("x").join() }]])],
]);

function opened() {
  const log = newLog(7, saved);

  log.push([bytesOf(entry("B1/y", "bob", [created("card")]))]);

  return log;
}

test("the room proves a saved edit from before the snapshot with its position and its digest", () => {
  const log = opened();

  expect(log.has(5, named("A", 2, "x"))).toBe(true);
  expect(log.has(6, named("A", 2, "x")), "another position").toBe(false);
  expect(log.has(5, named("A", 2, "y")), "another content").toBe(false);
  expect(log.has(5, named("A", 1, "x")), "another edit").toBe(false);
  expect(log.has(8, named("B", 1, "y"))).toBe(true);
  expect(log.has(1, named("B", 1, "y")), "a place that only the journal has").toBe(false);
});

test("the room finds an edit in the snapshot and in the entries after it", () => {
  const log = opened();

  expect(log.find(named("A", 2, "z"))).toEqual({ position: 5, digest: digest("x").join() });
  expect(log.find(named("B", 1, "z"))).toEqual({ position: 8, digest: digest("y").join() });
  expect(log.find(named("A", 3, "x"))).toBeUndefined();
  expect([log.base(), log.head(), log.at(7)]).toEqual([7, 8, undefined]);
});

test("the room forgets its oldest entries, never the newest batch, and still knows how much came after a place", () => {
  const kept = 10 * (100 + eachEntryBytes);
  const log = newLog(7, saved, kept);

  const add = (count: number) => {
    log.push(Array.from({ length: count }, () => new Uint8Array(100)));
  };

  for (let round = 0; round < 50; round += 1) {
    add(3);
    expect(log.head() - log.base(), `round ${round}`).toBeLessThanOrEqual(10 + 3);
    expect(log.at(log.head() - 2), "the newest batch").toBeDefined();
    expect(log.at(log.base()), "what the journal has").toBeUndefined();
    expect(log.at(log.base() + 1)).toBeDefined();
  }

  expect(log.head()).toBe(157);
  expect(log.bytesAfter(7), "since the room opened").toBe(15_000);
  expect(log.bytesAfter(0), "from before it opened").toBe(15_000);
  expect(log.bytesAfter(155), "of what it has").toBe(200);

  for (let position = 8; position < 157; position += 1) {
    const over = log.bytesAfter(position) - (157 - position) * 100;

    expect(over, `after ${position}`).toBeGreaterThanOrEqual(0);
    expect(over, `after ${position}`).toBeLessThanOrEqual(600);
  }

  add(100);
  expect(log.at(158), "all of a large batch").toBeDefined();
  add(0);
  expect(log.at(158), "after a group that stored nothing").toBeDefined();
});

test("a log that lives through many snapshots never counts too few bytes, and forgets the older counts", () => {
  const log = newLog(0, new Map(), 4000);
  const bytes = (after: number) => (log.head() - after) * 100;

  const add = (count: number) => {
    log.push(Array.from({ length: count }, () => new Uint8Array(100)));
  };

  let taken = 0;

  for (let round = 0; round < 50; round += 1) {
    add(7);

    const position = log.head();

    add(7);
    add(7);
    log.countFrom(position);

    for (let after = position; after <= log.head(); after += 1) {
      expect(log.bytesAfter(after), `after ${after}`).toBeGreaterThanOrEqual(bytes(after));
      expect(log.bytesAfter(after), `after ${after}`).toBeLessThanOrEqual(bytes(after) + 1000);
    }

    taken = position;
  }

  expect(log.bytesAfter(taken - 100), "only what came since the room opened").toBe(bytes(0));
});
