import { CoreTrapped } from "@sanguine.build/core";
import type { PartReading, Snapshots } from "@sanguine.build/journal";
import { packPart } from "@sanguine.build/proto/v1/pack";
import { expect, test } from "vite-plus/test";

import { decodeCoreInput } from "../../core/gen/core.ts";
import {
  asks,
  bytesOf,
  create,
  created,
  edit,
  entry,
  from,
  newCore,
  readEntries,
  set,
  startRun,
  withEdit,
} from "../../core/test/words.ts";
import { takes } from "../../testing/src/takes.ts";
import { claims, clockMarginMs } from "../src/budget.ts";
import {
  pageOf,
  eventually,
  hears,
  joined,
  named,
  newTab,
  reacts,
  restore,
  settle,
  type Tab,
  type World,
} from "./harness.ts";
import {
  type Changed,
  fills,
  isChecked,
  messagesIn,
  openWith,
  place,
  snapshotsIn,
} from "./with-snapshots.ts";

const move = (number: number, x = number) => edit(`A${number}/x`, "ann", [set("card", "x", x)]);
const entries = ["entry 1 is A1", "entry 2 is Pa1", "entry 3 is Pb1", "entry 4 is A2"];

async function closed(changed: Changed = {}, hasMore = true) {
  const here = openWith(changed);
  const reads: Array<number> = [];
  const ann = await joined(here, "A");

  here.clock.jump(5000);
  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  await fills(here, [1, 2]);
  await eventually("a checked snapshot", () => isChecked(here));
  await settle();

  if (hasMore) {
    ann.edit(move(2));
    await hears(ann, "A2 saved");
  }

  await here.another();
  ann.edit(move(99));
  await eventually("the end of the first room", () => ann.connection() === "closed");
  expect(await snapshotsIn(here)).toEqual(["checked at 3"]);
  expect(here.problems).toEqual([]);
  here.reads((from, after, really) => {
    reads.push(after);

    return really(from, after);
  });

  return { ...here, askedAfter: reads };
}

function partsThat(answer: (really: Snapshots["readPart"]) => Promise<PartReading>) {
  let left = 0;

  const journal: Changed["journal"] = (really) => ({
    readPart: (...given) => {
      if (left === 0) {
        return really.readPart(...given);
      }

      left -= 1;

      return answer(really.readPart);
    },
  });

  return {
    journal,
    next: (times: number) => {
      left = times;
    },
  };
}

async function comesBack(here: World, position = 4): Promise<Tab> {
  let isOver = false;

  const coming = joined(here, "A", { position }).finally(() => {
    isOver = true;
  });

  while (!isOver) {
    await settle();
    here.clock.pass(0);
  }

  return coming;
}

test("a room opens from the newest checked snapshot, and reads its last entry and what came after", async () => {
  const here = await closed();
  const ann = await comesBack(here);

  await settle();
  expect(here.askedAfter).toEqual([2]);
  expect(ann.heard).toEqual(["welcome ann as A at 4"]);
  ann.edit(move(3));
  await hears(ann, "A3 saved");
  expect(ann.savedAt).toEqual(["A3 at 5"]);
  expect(here.problems).toEqual([]);
});

test.each([
  ["nobody has checked", "stored"],
  ["a check has found wrong", "wrong"],
])("a canvas never opens from a snapshot that %s", async (_, state) => {
  const here = await closed();

  here.database.prepare("UPDATE snapshot SET state = ?").run(state);

  const ann = await comesBack(here);

  expect(here.askedAfter[0], "it reads its log from the first entry").toBe(0);
  ann.edit(move(3));
  await hears(ann, "A3 saved");
  expect(ann.savedAt).toEqual(["A3 at 5"]);
});

test("agents wait for the holds of a dead owner, also when the room opens from a snapshot", async () => {
  const here = await closed();

  await takes(here.journal, "canvas");
  here.database.exec("UPDATE canvas SET extended = extended - 5000");

  const ann = await comesBack(here);
  const bot = await joined(here, "B", { author: "bot for ann" });

  expect(here.askedAfter[0], "from the snapshot").toBe(2);
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  bot.edit(edit("B2/x", "bot 5/ann", [set("card", "y", 1)]));
  ann.edit(move(3));
  await hears(ann, "A3 saved");

  for (let passed = 0; passed < claims.lastsMs; passed += 250) {
    here.clock.pass(250);
    await settle();
  }

  expect(bot.heard).not.toContain("B2 saved");
  here.clock.pass(clockMarginMs);
  await hears(bot, "B2 saved");
});

test("a saved edit from before the snapshot is saved at its old position, and never twice", async () => {
  const here = await closed();
  const ann = await comesBack(here);

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  ann.edit(move(2));
  await hears(ann, "A2 saved");
  expect(ann.savedAt).toEqual(["A1 at 1", "A2 at 4"]);
  ann.edit(edit("A1/y", "ann", [create("other")]));
  await hears(ann, "A1 refused numberReused");
  expect(await here.journal.listSnapshots(place)).toMatchObject({ head: 4 });
  expect(here.problems).toEqual([]);
});

test.each([false, true])(
  "an edit that its client had settled before the snapshot is saved at its old position when it comes again, also when it once stopped a core here: %s (E3)",
  async (hasTrapped) => {
    let isPlanted = hasTrapped;

    const here = openWith({
      host: {
        openCore: async () => {
          const core = await newCore();

          return {
            ...core,
            step: (bytes) => {
              const input = decodeCoreInput(bytes);

              if (isPlanted && input.ok && input.value.kind.case === "decide") {
                throw new CoreTrapped("planted");
              }

              return core.step(bytes);
            },
          };
        },
      },
    });

    const first = edit("A1/x", "ann", [create("card", { x: 0 })]);

    if (hasTrapped) {
      const words: Array<string> = [];

      for (let time = 0; time < 5 && !words.includes("A1 refused trapped"); time += 1) {
        const early = await joined(here, "A");

        early.edit(first);
        await settle();
        here.clock.pass(1000);
        await settle();
        words.push(...early.heard);
        early.leaves();
        here.clock.pass(60_000);
      }

      expect(words).toContain("A1 refused trapped");
      isPlanted = false;
      await here.another(async (owner) => {
        const { madeAt, random, digest } = named(first.edit);

        await here.journal.commit({
          ...{ ...owner, log: "", expectedHead: 0, batchId: "of another server" },
          entries: [
            bytesOf(withEdit(entry("A1/x", "ann", [created("card", { x: 0 })]), { digest })),
          ],
          edits: [{ madeAt, random, digest, position: 1 }],
        });
      });
    }

    const ann = await joined(here, "A");

    if (!hasTrapped) {
      ann.edit(first);
      await hears(ann, "A1 saved");
    }

    ann.edit({ ...move(2), oldestOpenEdit: 2 });
    await hears(ann, "A2 saved");
    await fills(here, [1, 2]);
    await eventually("a checked snapshot", () => isChecked(here));
    await settle();
    await here.another();
    ann.edit(move(99));
    await eventually("the end of the first room", () => ann.connection() === "closed");

    const again = await comesBack(here);

    again.edit(first);
    await hears(again, "A1 saved");
    expect(again.savedAt).toEqual(["A1 at 1"]);
  },
);

test("a page that has nothing gets the older entries from the journal, and pages at one place share a read", async () => {
  const here = await closed();
  const tabs = ["A", "B", "C"].map((name) => ({ name, tab: newTab(here, "ann") }));

  for (const { name, tab } of tabs) {
    here.clients.set(name, "ann");
    tab.say({
      case: "hello",
      value: {
        protocol: 7,
        clientId: name,
        historyId: "",
        position: 0,
        page: pageOf(name),
        pass: "",
      },
    });
  }

  for (const { name, tab } of tabs) {
    await hears(tab, "entry 4 is A2");
    expect(
      tab.heard.filter((line) => /^entry \d is/u.test(line)),
      name,
    ).toEqual(entries.filter((line) => !line.includes("P")));
    expect(tab.heard.filter((line) => line.startsWith("entry 2, ")).length).toBeGreaterThan(1);
    expect(tab.heard.filter((line) => line.startsWith("entry 3, ")).length).toBeGreaterThan(1);
  }

  expect(here.askedAfter[0]).toBe(2);
  expect(new Set(here.askedAfter).size).toBe(here.askedAfter.length);
  expect(here.problems).toEqual([]);
});

test("a read of older entries that fails is tried again, and the page gets everything", async () => {
  const here = await closed();
  let failures = 0;

  here.reads(async (from, after, really) => {
    if (after === 0 && failures < 2) {
      failures += 1;
      throw new Error("no answer");
    }

    return really(from, after);
  });

  const ann = await comesBack(here, 0);

  for (let tries = 0; tries < 2; tries += 1) {
    await settle();
    here.clock.pass(10_000);
  }

  await hears(ann, "entry 4 is A2");
  expect(failures).toBe(2);
  expect(here.problems).toEqual([]);
});

test("a room that reads older entries and hears of another server ends", async () => {
  const here = await closed();

  here.reads(async (from, after, really) => {
    if (after === 0) {
      return { tag: "other_fence", fence: 99 };
    }

    return really(from, after);
  });

  const ann = await comesBack(here, 0);

  await eventually("a room that steps down", () => ann.connection() === "closed");
  expect(ann.heard.filter((line) => line.startsWith("entry"))).toEqual([]);
  expect(here.problems).toEqual([]);
});

test("a restore while the room reads older entries ends the room, and the next one goes on", async () => {
  const here = await closed();

  here.reads(async (from, after, really) => {
    if (after === 0) {
      here.reads((...asked) => really(asked[0], asked[1]));
      restore(here, 4);
    }

    return really(from, after);
  });

  const ann = await comesBack(here, 0);

  await eventually("a room that steps down", () => ann.connection() === "closed");
  expect(ann.heard).toContain("reconnect");

  const again = await comesBack(here, 0);

  await hears(again, "entry 4 is A2");
  again.edit(from("restored", move(3)));
  await hears(again, "A3 saved");
  expect(messagesIn(here)).toEqual([]);
});

test.each([
  ["no entry", { tag: "entries", head: 4, entries: [] }],
  ["a later start of the log", { tag: "starts_at", position: 3 }],
] as const)("the operator hears of %s where older entries must be", async (_, answer) => {
  const here = await closed();

  here.reads(async (from, after, really) =>
    after === 0 ? { ...answer, entries: [] } : really(from, after),
  );

  const ann = await comesBack(here, 0);

  await eventually("a room that steps down", () => ann.connection() === "closed");
  expect(messagesIn(here)).toEqual([expect.stringContaining("are gone from the journal")]);
});

test.each(["the list of snapshots", "a part of a snapshot", "the log"])(
  "a restore before a new room reads %s only makes it claim again",
  async (where) => {
    let isNext = false;

    const goesBack = (at: string) => {
      if (isNext && at === where) {
        isNext = false;
        restore(here, 4);
      }
    };

    const here: Awaited<ReturnType<typeof closed>> = await closed({
      journal: (really) => ({
        listSnapshots: (...asked) => {
          goesBack("the list of snapshots");

          return really.listSnapshots(...asked);
        },
        readPart: (...asked) => {
          goesBack("a part of a snapshot");

          return really.readPart(...asked);
        },
      }),
    });

    here.reads((from, after, really) => {
      goesBack("the log");

      return really(from, after);
    });
    isNext = true;

    const ann = newTab(here);

    await eventually("a room that steps down", () => ann.connection() === "closed");
    expect(messagesIn(here)).toEqual([]);

    const again = await comesBack(here, 4);

    again.edit(from("restored", move(3)));
    await hears(again, "A3 saved");
    expect(messagesIn(here)).toEqual([]);
  },
);

test("a room that hears restored twice at once counts once", async () => {
  const here = await closed();
  const alerts: Array<number> = [];

  for (let round = 1; round <= 3; round += 1) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const { length } = here.looks;
    const restored = { tag: "restored", history: "new", earlier: ["history"] } as const;
    let isReading = false;

    here.reads(async (from_, after, really) => {
      if (after > 0) {
        return really(from_, after);
      }

      isReading = true;
      await promise;

      return { ...restored, earlier: [...restored.earlier] };
    });
    here.finds(async () => {
      await promise;

      return { ...restored, earlier: [...restored.earlier] };
    });

    const ann = await comesBack(here, 0);

    ann.edit(move(7));
    await eventually("two questions", () => isReading && here.looks.length > length);
    resolve();
    await eventually("a room that steps down", () => ann.connection() === "closed");
    await settle();
    alerts.push(here.problems.length);
  }

  expect(alerts).toEqual([0, 0, 1]);
});

test("the time of the next entry is not before the last one, also when the snapshot has them all", async () => {
  const here = await closed({}, false);

  here.clock.jump(1000);

  const ann = await comesBack(here, 3);

  ann.edit(move(2));
  await hears(ann, "A2 saved");

  const newest = here.batches.at(-1)?.entries ?? [];

  expect(readEntries(newest).map(({ savedAt }) => savedAt)).toEqual([5000]);
});

test("a core that took one part before a damaged one is not used again", async () => {
  let isOn = false;

  const here = await closed({
    journal: (really) => ({
      readPart: async (from, name, number) =>
        isOn && number > 0 ? { tag: "damaged" } : really.readPart(from, name, number),
    }),
  });

  isOn = true;

  const ann = await comesBack(here);

  expect(here.askedAfter).toEqual([0, 3]);
  ann.edit(move(3));
  await hears(ann, "A3 saved");
  expect(messagesIn(here)).toEqual([expect.stringContaining("is damaged (P8)")]);
});

test.each<[string, () => Promise<PartReading>]>([
  ["does not fit its digest", async () => ({ tag: "damaged" })],
  ["does not unpack", async () => ({ tag: "part", bytes: Uint8Array.of(1, 2, 3) })],
  [
    "is not a part",
    async () => ({ tag: "part", bytes: await packPart(Uint8Array.of(255, 255, 255)) }),
  ],
])(
  "when a part %s, the canvas opens from its log, and the snapshot goes after the next edit",
  async (_, answer) => {
    const parts = partsThat(answer);
    const here = await closed({ journal: parts.journal });

    parts.next(1);

    const ann = await comesBack(here);

    expect(here.askedAfter).toEqual([0, 3]);
    expect(messagesIn(here)).toEqual([expect.stringContaining("is damaged (P8)")]);
    expect(await snapshotsIn(here), "before an edit").toEqual(["checked at 3"]);
    ann.edit(move(3));
    await hears(ann, "A3 saved");
    expect(ann.savedAt).toEqual(["A3 at 5"]);
    await eventually("a new checked snapshot", async () =>
      (await snapshotsIn(here)).every((line) => line === "checked at 5"),
    );
    expect(messagesIn(here)).toHaveLength(1);
  },
);

test("an older checked snapshot is next when the newest one is damaged", async () => {
  const parts = partsThat(async () => ({ tag: "damaged" }));
  const here = openWith({ journal: parts.journal });
  const reads: Array<number> = [];

  await fills(here, [1, 2]);
  await eventually("a checked snapshot", () => isChecked(here));
  await fills(here, [3, 4, 5]);
  await eventually(
    "two checked snapshots",
    async () => (await snapshotsIn(here)).join() === "checked at 5,checked at 2",
  );

  const old = await joined(here, "A");

  await here.another();
  old.edit(edit("A1/x", "ann", [create("card")]));
  await eventually("the end of the first room", () => old.connection() === "closed");
  here.reads((from, after, really) => {
    reads.push(after);

    return really(from, after);
  });
  parts.next(1);
  await comesBack(here, 5);
  expect(reads[0]).toBe(1);
  expect(messagesIn(here)).toHaveLength(1);
});

test("a snapshot that leaves the list while a canvas opens from it is no damage", async () => {
  const parts = partsThat(async () => ({ tag: "gone" }));
  const here = await closed({ journal: parts.journal });

  parts.next(1);
  await comesBack(here);
  expect(here.askedAfter).toEqual([2]);
  expect(here.problems).toEqual([]);
});

test("a core that stops at a part costs no canvas, and the snapshot stays to be looked at", async () => {
  let isPlanted = false;

  const here = await closed({
    host: {
      openCore: async () => {
        const core = await newCore();

        return {
          ...core,
          step: (bytes) => {
            const input = decodeCoreInput(bytes);

            if (isPlanted && input.ok && input.value.kind.case === "loadPart") {
              throw new CoreTrapped("planted");
            }

            return core.step(bytes);
          },
        };
      },
    },
  });

  isPlanted = true;

  const ann = await comesBack(here);

  ann.edit(move(3));
  await hears(ann, "A3 saved");
  await settle();
  expect(here.askedAfter).toEqual([0, 3]);
  expect(messagesIn(here)).toEqual([expect.stringContaining("a core stopped at the snapshot")]);
  expect(await snapshotsIn(here)).toEqual(["checked at 3"]);
});

test("a canvas with a cut log and no snapshot that works does not open, and says why (P8)", async () => {
  let start = 1;
  const parts = partsThat(async () => ({ tag: "damaged" }));

  const here = await closed({
    journal: (really) => ({
      ...parts.journal?.(really),
      listSnapshots: async (from) => {
        const list = await really.listSnapshots(from);

        return list.tag === "snapshots" ? { ...list, start } : list;
      },
    }),
  });

  start = 3;
  parts.next(1);

  const tab = newTab(here);

  tab.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "history",
      position: 4,
      page: pageOf("A"),
      pass: "",
    },
  });
  await reacts(tab);
  await eventually("a closed connection", () => tab.connection() === "closed");
  expect(tab.heard.filter((line) => line.startsWith("welcome"))).toEqual([]);
  expect(messagesIn(here)[0]).toContain("is damaged (P8)");
  expect(here.problems[1]?.error).toMatchObject({
    cause: { message: expect.stringContaining("its log starts at 3 (P8)") },
  });
  expect(here.askedAfter).toEqual([]);
});

test("a room without a snapshot keeps only its newest entries, and everybody still gets all of them once", async () => {
  const here = openWith({ host: { memory: { keptLogBytes: 0 }, snapshots: undefined } });
  const reads: Array<number> = [];
  const ann = await joined(here, "A");
  const first = edit("A1/x", "ann", [create("card", { x: 0 })]);

  here.reads((from, after, really) => {
    reads.push(after);

    return really(from, after);
  });
  ann.edit(first);

  for (let number = 2; number <= 40; number += 1) {
    ann.edit(move(number));
    await hears(ann, `A${number} saved`);
  }

  expect(reads, "a page that is not behind needs no read").toEqual([]);

  const ben = await joined(here, "B", { author: "ben", position: 0 });

  await hears(ben, "entry 40 is A40");
  expect(ben.heard.filter((line) => line.startsWith("entry"))).toEqual(
    Array.from({ length: 40 }, (_, index) => `entry ${index + 1} is A${index + 1}`),
  );
  expect(reads[0]).toBe(0);

  ann.edit(first);
  await eventually("a second answer", () => ann.savedAt.length === 41);
  expect(ann.savedAt.at(-1)).toBe("A1 at 1");
  ann.edit(move(41));
  await hears(ann, "A41 saved");
  await hears(ben, "entry 41 is A41");
  expect(here.problems).toEqual([]);
});

test("a room that forgot most of its log while it opened still knows that a snapshot is due", async () => {
  const growth = { leastBytes: 64 * 1024 * 1024 };
  const here = openWith({ growth, host: { memory: { keptLogBytes: 0 } } });
  const ann = await joined(here, "A");

  await fills(here, [1, 2, 3]);
  await settle();
  expect(await snapshotsIn(here)).toEqual([]);
  growth.leastBytes = 2.5 * 1024 * 1024;
  await here.another();
  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await eventually("the end of the first room", () => ann.connection() === "closed");

  const again = await comesBack(here, 0);

  again.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(again, "A1 saved");
  await eventually("a checked snapshot", () => isChecked(here));
});

test("S16: a cut keeps the pass boundary but forgets the request id", async () => {
  const here = openWith();

  const remove = () =>
    here.rooms.endAccess("canvas", {
      personId: "ben",
      endsRuns: true,
      by: "owner",
      requestId: new Uint8Array(16).fill(4),
    });

  expect(await remove()).toEqual({ tag: "stored", history: "history", position: 1 });
  await fills(here, [1, 2]);
  await eventually("a checked snapshot", () => isChecked(here));
  await settle();
  await here.rooms.reopen("canvas");
  here.database.exec("DELETE FROM entry WHERE position = 1");
  const door = await here.rooms.door("canvas");
  expect(door.endedAt("ben")).toBe(1);
  expect(await remove()).toEqual({ tag: "stored", history: "history", position: 4 });
  expect(door.endedAt("ben")).toBe(4);
});
