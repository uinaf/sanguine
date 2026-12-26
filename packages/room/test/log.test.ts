import { expect, test } from "vite-plus/test";

import { bytesOf, create, created, edit, entry } from "../../core/test/words.ts";
import { newLog, type SavedEdits } from "../src/log.ts";
import { answerFromLog, newTraps } from "../src/traps.ts";

const digest = (text: string): Uint8Array => new TextEncoder().encode(text.repeat(32));

const named = (clientId: string, number: number, text: string) => ({
  ...{ clientId, number },
  digest: digest(text),
});

const saved: SavedEdits = new Map([
  ["A", { floor: 2, places: new Map([[2, { position: 5, digest: digest("x").join() }]]) }],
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
  expect([log.base, log.head(), log.at(7), log.after(0).length]).toEqual([7, 8, undefined, 1]);
});

test("an edit that once stopped the core is not refused when its client had settled it before the snapshot", () => {
  const log = opened();

  const answerTo = (clientId: string, number: number) => {
    const { edit: changed } = edit(`${clientId}${number}/x`, "ann", [create("card")]);
    const traps = newTraps(() => new Promise(() => {}));

    traps.taken.set(`${number} ${clientId}`, changed.digest.join());

    return answerFromLog(traps, changed, log)?.case;
  };

  expect(answerTo("A", 1), "settled, so the core says forgotten").toBeUndefined();
  expect(answerTo("A", 3), "never saved").toBe("refused");
  expect(answerTo("C", 1), "a client that the snapshot does not name").toBe("refused");
});
