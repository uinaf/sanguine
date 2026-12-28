import { LaterReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  endRun,
  seenUpTo,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { rate, snapshots, unusedMs } from "../src/budget.ts";
import { longestOf, newLength } from "../src/length.ts";
import { newLog } from "../src/log.ts";
import type { Host } from "../src/rooms.ts";
import { eventually, hears, joined, passesMs, settle, type Tab, type World } from "./harness.ts";
import { type Changed, messagesIn, openWith, snapshotsIn } from "./with-snapshots.ts";

const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

async function atLimit({ host, ...changed }: Changed = {}, entries = 6) {
  const notes: Array<string> = [];

  const note = (line: string) => {
    notes.push(line);
  };

  const here = openWith({ ...changed, host: { longestLog: { entries }, note, ...host } });
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");

  for (let number = 2; number <= entries; number += 1) {
    ann.edit(move(number));
    await hears(ann, `A${number} saved`);
  }

  return { here, ann, notes };
}

const savedAtOnce = (here: World, { heard }: Tab, line: string) =>
  eventually(line, () => {
    here.clock.pass(0);

    return heard.includes(line);
  });

const answersOf = ({ heard }: Tab) => heard.filter((line) => line.endsWith(" saved"));

const neverChecked: Changed = {
  check: () => async () => ({
    outcome: { tag: "failed", message: "no worker" },
    damaged: new Set(),
  }),
};

const noSnapshots: Partial<Host> = { snapshots: undefined };

test("a canvas at its limit takes no edit before the next checked snapshot, and the edit that waits starts it", async () => {
  const { here, ann, notes } = await atLimit();

  await settle();
  expect(await snapshotsIn(here), "the log is far too small for one").toEqual([]);

  const batches = here.batches.length;

  ann.edit(move(7));
  await savedAtOnce(here, ann, "A7 saved");
  expect(ann.heard).toContain("later 7");
  expect(ann.heard.indexOf("later 7")).toBeLessThan(ann.heard.indexOf("A7 saved"));
  expect(new Set(ann.whyLater())).toEqual(new Set([LaterReason.needsSnapshot]));
  expect(await snapshotsIn(here)).toEqual(["checked at 6"]);
  expect(here.batches.length, "one batch for the edit").toBe(batches + 1);
  expect(messagesIn(here)).toEqual([
    '"canvas" has 3 changes since its newest checked snapshot. At 6 changes or 134217728 bytes, new ones wait for another snapshot. The server takes the next one by itself',
    '"canvas" has 6 changes since its newest checked snapshot, so new ones wait for another snapshot. What was saved is safe. The server takes the next one by itself',
  ]);
  expect(notes).toEqual(['"canvas" has a new checked snapshot. Saving goes on.']);
  await settle();
  expect(here.clock.sleeping(), "nothing goes on in a quiet room").toEqual([]);
});

test("a canvas counts bytes, too", async () => {
  const { here, ann } = await atLimit({ host: { longestLog: { bytes: 600 } } }, 1);
  let number = 1;

  while (ann.whyLater().length === 0) {
    number += 1;
    ann.edit(move(number));
    await settle();
  }

  expect(number).toBeLessThan(12);
  await savedAtOnce(here, ann, `A${number} saved`);
});

test("losing the newest checked snapshot counts the log from the one before it", async () => {
  let damage = true;
  const growth = { leastBytes: 1, partBytes: 1 };

  const here = openWith({
    growth,
    host: { longestLog: { entries: 2 } },
    check:
      (really) =>
      async (...args) =>
        damage
          ? really(...args)
          : {
              outcome: { tag: "failed", message: "no worker" },
              damaged: new Set(),
            },
    journal: (real) => ({
      readPart: async (...args) => {
        if (damage) {
          damage = false;

          return { tag: "damaged" };
        }

        return real.readPart(...args);
      },
    }),
  });

  const ann = await joined(here, "A");

  for (let n = 1; n <= 3; n += 1) {
    ann.edit(n === 1 ? edit("A1/x", "ann", [create("card")]) : move(n));
    await savedAtOnce(here, ann, `A${n} saved`);

    if (n < 3) {
      await eventually(
        "a checked snapshot",
        async () => (await snapshotsIn(here))[0] === `checked at ${n}`,
      );
    }
  }

  await eventually("the damaged snapshot is gone", () =>
    messagesIn(here).some((line) => line.includes("no worker")),
  );
  ann.edit(move(4));
  await hears(ann, "A4 saved");
  ann.edit(move(5));
  await settle();
  expect(ann.heard).toContain("later 5");
  expect(ann.heard).not.toContain("A5 saved");
});

test("while no snapshot succeeds, the room tries again each minute, and no edit is stored", async () => {
  let checks = 0;
  const first = Promise.withResolvers<void>();
  const urgent = new Set<boolean>();

  const { here, ann } = await atLimit({
    check: () => async (_place, _name, _stopped, isUrgent) => {
      checks += 1;
      urgent.add(isUrgent);
      await first.promise;

      return { outcome: { tag: "failed", message: "no worker" }, damaged: new Set() };
    },
  });

  const batches = here.batches.length;

  ann.edit(move(7));
  await eventually("the first check", () => checks === 1);
  await passesMs(here, 4000);
  first.resolve();
  await settle();

  for (let minute = 1; minute <= 12; minute += 1) {
    await passesMs(here, snapshots.pauseMs - rate.tellMs);
    expect(checks, `before minute ${minute} is over`).toBe(minute);
    await passesMs(here, rate.tellMs);
    await eventually(`the check after ${minute} minutes`, () => checks === minute + 1);
    await settle();
  }

  expect(urgent, "the host must not put it off").toEqual(new Set([true]));
  expect(here.batches).toHaveLength(batches);
  expect(ann.heard).not.toContain("A7 saved");
  expect(ann.connection()).toBe("open");
  expect(messagesIn(here).filter((line) => line.includes("since its newest"))).toHaveLength(2);
});

test("a stop goes through at the limit, also of somebody whose edit waits, and so does an undo", async () => {
  const here = openWith({ ...neverChecked, host: { longestLog: { entries: 3 } } });
  const bot = await joined(here, "B", { author: "bot for ann" });
  const ann = await joined(here, "A");
  const other = await joined(here, "C", { author: "ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  bot.edit(seenUpTo(2, edit("B2/x", "bot 2/ann", [set("card", "x", 1)])));
  await hears(bot, "B2 saved");

  bot.edit(edit("B3/x", "bot 2/ann", [create("more")]));
  ann.edit(move(2));
  await settle();
  ann.edit(asks("A3/x", "ann", endRun(2, "stopped")));
  await hears(ann, "A3 saved");
  ann.edit(asks("A4/x", "ann", undoRun(2)));
  await settle();
  expect(ann.heard).not.toContain("A4 saved");
  other.edit(asks("C1/x", "ann", undoRun(2)));
  await hears(other, "C1 saved");
  expect(answersOf(ann), "her edit waits").toEqual(["A1 saved", "A3 saved"]);
  expect(answersOf(bot), "the agent cannot go on").toEqual(["B1 saved", "B2 saved"]);
});

test("an edit that is saved already hears it at the limit, and without snapshots every other one waits", async () => {
  const { here, ann } = await atLimit({ host: noSnapshots });

  ann.edit(move(6));
  await eventually("a second answer", () => ann.savedAt.length === 7);
  expect(ann.savedAt.slice(-2)).toEqual(["A6 at 6", "A6 at 6"]);
  ann.edit(move(7));
  await passesMs(here, 3 * rate.tellMs);
  expect(ann.heard.filter((line) => line === "later 7")).toHaveLength(4);
  expect(messagesIn(here).at(-1)).toContain("This server takes no snapshots of it");
});

test.each([
  ["above half of it", 4, "so its new ones wait", "At 6 changes"],
  ["at it", 6, "At 6 changes", "so new ones wait for another snapshot"],
])("a canvas that opens %s says so at once, without an edit", async (_, entries, not, says) => {
  const { here, ann } = await atLimit(
    { ...neverChecked, host: { longestLog: { entries: 6 } } },
    entries,
  );

  ann.leaves();
  await settle();
  await passesMs(here, unusedMs + 1000);
  here.problems.length = 0;
  await joined(here, "B");
  await settle();

  const lines = messagesIn(here).filter((line) => line.includes("since its newest"));

  expect(lines).toEqual([expect.stringContaining(says)]);
  expect(lines[0]).not.toContain(not);
});

test("a snapshot that leaves more than half says that saving goes on, and warns of the half", () => {
  const log = newLog(0, new Map(), 0);
  const heard: Array<string> = [];

  const length = newLength({ entries: 10, bytes: 1e6 }, log, (state, entries) => {
    heard.push(`${state} at ${entries}`);
  });

  const add = (count: number) => {
    const more = Array.from({ length: count }, () => new Uint8Array(10));

    log.push(more);
    length.grow(more);
  };

  add(10);
  length.checked(4);
  expect([length.isFull(), heard]).toEqual([false, ["full at 10", "over at 6", "half at 6"]]);
  add(4);
  length.checked(14);
  add(5);
  expect(heard.slice(3)).toEqual(["full at 10", "over at 0", "half at 5"]);
  length.checked(19);
  expect(log.bytesAfter(12), "the counts before the snapshot are gone").toBe(190);
});

test("damage before the opening position stops edits until the room can count bytes again", () => {
  const log = newLog(2);
  const heard: Array<string> = [];
  const length = newLength(longestOf(), log, (state) => heard.push(state));

  log.push([new Uint8Array(10)]);
  length.checked(0);
  length.tell();
  expect([length.isFull(), heard]).toEqual([true, ["damaged"]]);
  length.checked(3);
  expect([length.isFull(), heard]).toEqual([false, ["damaged", "over"]]);
});

test("a host can only make the limit lower", () => {
  expect(longestOf({ entries: 7 }).entries).toBe(7);
  expect(() => longestOf({ entries: 2_000_000 })).toThrow(RangeError);
  expect(() => longestOf({ bytes: 0 })).toThrow(RangeError);
  expect(() => longestOf({ entries: Number.NaN })).toThrow(RangeError);
});
