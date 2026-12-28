import { expect, onTestFinished, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import { openRooms } from "../../room/src/rooms.ts";
import { eventually, hears, joined, openWorld, passesMs, settle } from "../../room/test/harness.ts";
import { snapshotsIn } from "../../room/test/with-snapshots.ts";
import { checkElsewhere } from "../src/checks.ts";

const minute = 60_000;
const zero = 100_000;

async function pending(isTold: boolean, age: number, beforeEdit = false) {
  const requests: Array<number> = [];
  const reads: Array<number> = [];
  let syncMs = 0;
  const kept = new Map([["check", JSON.stringify({ tries: 2, at: zero, isTold })]]);

  const world = openWorld({ longestLog: { entries: 1 } }, (journal) => ({
    journal,
    ...(beforeEdit && { growth: { leastBytes: 1 } }),
    check: checkElsewhere({
      journal,
      storage: {
        get: async (key) => {
          reads.push(world.clock.now() - zero);

          return kept.get(key);
        },
        put: async (key, value) => {
          kept.set(key, value);
        },
        sync: async () => {
          if (syncMs > 0) {
            await world.clock.sleep(syncMs, new AbortController().signal);
          }
        },
      },
      checkers: {
        getByName: () => ({
          fetch: async () => {
            requests.push(world.clock.now() - zero);

            return new Response("unavailable", { status: 503 });
          },
        }),
      },
      now: () => world.clock.now(),
      sleep: (ms, signal) => world.clock.sleep(ms, signal),
    }),
  }));

  world.clock.jump(zero + age);
  let rooms = world.rooms;
  let ann = await joined(world, "A");
  ann.edit(edit("A1/x", "ann", [create("card", { x: 1 })]));
  await hears(ann, "A1 saved");

  const send = async () => {
    ann.edit(edit("A2/x", "ann", [set("card", "x", 2)]));
    await hears(ann, "later 2");
  };

  if (!beforeEdit) {
    await send();
  }

  await eventually(
    "a stored snapshot",
    async () => (await snapshotsIn(world))[0] === "stored at 1",
  );
  await eventually("the saved checker pause", () => reads.length > 0);
  await settle();
  onTestFinished(async () => {
    if (rooms !== world.rooms) {
      await rooms.stop();
    }
  });

  const advance = async (ms: number) => {
    await passesMs(world, ms);
    await settle();
  };

  return {
    requests,
    reads,
    advance,
    send,
    stop: () => rooms.stop(),
    delaySync: (ms: number) => {
      syncMs = ms;
    },
    alerts: () =>
      world.problems.filter(({ error }) => error.message.includes("no snapshot for now")).length,
    restart: async () => {
      await rooms.stop();
      rooms = openRooms(world.host("next server"), world.out);
      ann = await joined({ ...world, rooms }, "A");
      await send();
      await settle();
    },
  };
}

test("P11: storing a new failure takes time out of its pause", async () => {
  const trial = await pending(true, minute + 1);
  trial.delaySync(1000);
  await trial.advance(2000);
  await trial.advance(1000);
  trial.delaySync(0);
  await trial.advance(minute - 1001);
  expect(trial.requests).toEqual([minute + 1]);
  await trial.advance(1);
  expect(trial.requests).toEqual([minute + 1, 2 * minute + 2001]);
});

test.each([999, 1000, 1001, 4999, 5000, 5001])(
  "P11: the checker retries once with %i ms left on reopening",
  async (left) => {
    const trial = await pending(false, minute - left);
    await trial.advance(left - 1);
    expect(trial.requests).toEqual([]);
    await trial.advance(1);
    expect(trial.requests).toEqual([minute]);
    expect(trial.reads).toEqual([minute - left, minute]);
    expect(trial.alerts()).toBe(1);
  },
);

test.each([1000, 4999, 5000, 5001])(
  "P11: stopping the room with %i ms left cancels the retry",
  async (left) => {
    const trial = await pending(false, minute - left);
    await trial.advance(left - 1);
    await trial.stop();
    await trial.advance(1);
    expect(trial.requests).toEqual([]);
    expect(trial.reads).toEqual([minute - left]);
    expect(trial.alerts()).toBe(1);
  },
);

test.each([true, false])(
  "P11: a check at 59 seconds keeps its deadline across restarts (told: %s)",
  async (told) => {
    const trial = await pending(told, 58_000);
    await trial.advance(1000);
    await trial.restart();
    await trial.advance(999);
    await trial.restart();
    expect(trial.requests).toEqual([]);
    await trial.advance(1);
    expect(trial.requests).toEqual([minute]);
    await trial.advance(2000);
    await trial.advance(minute - 1);
    expect(trial.requests).toEqual([minute]);
    await trial.advance(1);
    expect(trial.requests).toEqual([minute, 2 * minute + 2000]);
    expect(trial.reads).toEqual([58_000, 59_000, 59_999, minute, 2 * minute + 2000]);
    expect(trial.alerts()).toBe(told ? 0 : 1);
  },
);

test.each([true, false])("P11: an overdue check starts on reopening (told: %s)", async (told) => {
  const trial = await pending(told, minute + 1);
  expect(trial.requests).toEqual([minute + 1]);
  expect(trial.alerts()).toBe(told ? 0 : 1);
});

test.each([59_000, 61_000])("P11: an edit arrives during a longer pause at %i ms", async (age) => {
  const trial = await pending(true, 30_000, true);
  await trial.advance(age - 30_000);
  expect(trial.reads).toEqual([30_000]);
  expect(trial.requests).toEqual([]);
  await trial.send();
  await trial.advance(Math.max(0, minute - age));
  expect(trial.requests).toEqual([Math.max(age, minute)]);
});

test("P11: a future time starts one fresh pause", async () => {
  const trial = await pending(false, -10_000);
  await trial.advance(minute - 1);
  expect(trial.requests).toEqual([]);
  await trial.advance(1);
  expect(trial.requests).toEqual([50_000]);
  expect(trial.alerts()).toBe(1);
});
