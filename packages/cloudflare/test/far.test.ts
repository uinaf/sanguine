import { onTestFinished, expect, test, vi } from "vite-plus/test";

import { answerMs, nextCheckMs } from "../src/budget.ts";
import { checkElsewhere } from "../src/checks.ts";
import { openFar } from "../src/far.ts";
import type { ObjectNamespace } from "../src/platform.ts";

const [minute = 0] = nextCheckMs;

function afterCrash(at: number) {
  const kept = new Map([["check", JSON.stringify({ tries: 1, at, isTold: false })]]);
  const clock = { now: at };
  let begun = 0;

  const check = checkElsewhere({
    storage: {
      get: async (key) => kept.get(key),
      put: async (key, value) => {
        kept.set(key, value);
      },
      sync: async () => {},
    },
    journal: {
      listSnapshots: async () => {
        begun += 1;

        return { tag: "restored", history: "two", earlier: [] };
      },
      readPart: () => expect.fail("no snapshot to read"),
      read: () => expect.fail("no log to read"),
    },
    checkers: { getByName: () => expect.fail("no core to open") },
    now: () => clock.now,
    sleep: async () => {},
  });

  return {
    clock,
    begun: () => begun,
    crashes: (tries: number) => {
      kept.set("check", JSON.stringify({ tries, at: clock.now, isTold: true }));
    },
    next: async (isUrgent = false) => {
      const place = { canvas: "plan", history: "one", fence: 1 };
      const { outcome } = await check(place, "snapshot", new AbortController().signal, isUrgent);

      return outcome.tag;
    },
  };
}

test("the operator hears of a check that ended its canvas, also when the next edit comes after the wait", async () => {
  const { clock, next, begun } = afterCrash(1000);

  clock.now += minute * 5;
  expect(await next()).toBe("failed");
  expect(begun(), "checks before the operator has heard it").toBe(0);
  await next();
  expect(begun()).toBe(1);
});

test("a clock that goes backwards begins no check, and the wait starts again", async () => {
  const { clock, next, begun } = afterCrash(minute * 100);

  await next();
  clock.now = minute;
  expect(await next()).toBe("later");
  clock.now += minute - 1;
  expect(await next()).toBe("later");
  expect(begun()).toBe(0);
  clock.now += 1;
  await next();
  expect(begun()).toBe(1);
});

test.each([
  ["nobody waits for it", false, [1, 11, 1451, 2891]],
  ["edits wait for it", true, [1, 2, 3, 4]],
])(
  "while each check ends its canvas and %s, the next come in these minutes",
  async (_, isUrgent, wanted) => {
    const { clock, next, crashes, begun } = afterCrash(0);
    const minutes: Array<number> = [];

    await next(isUrgent);

    while (minutes.length < wanted.length && clock.now < 3 * 1440 * minute) {
      clock.now += minute;

      const before = begun();

      await next(isUrgent);

      if (begun() > before) {
        minutes.push(clock.now / minute);
        crashes(1 + minutes.length);
      }
    }

    expect(minutes).toEqual(wanted);
  },
);

test("a checker that never answers costs 30 seconds, and nothing stays open", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const asked: Array<Request> = [];

  const checkers: ObjectNamespace = {
    getByName: () => ({
      fetch: async (request) => {
        asked.push(request);

        return new Promise(() => {});
      },
    }),
  };

  const core = openFar(checkers, "plan");
  const answer = expect(core.step(new Uint8Array())).rejects.toMatchObject({ why: "silence" });

  await vi.advanceTimersByTimeAsync(answerMs);
  await answer;

  const closing = Promise.race([
    core[Symbol.asyncDispose]().then(() => "closed"),
    new Promise((resolve) => {
      setTimeout(resolve, 1000, "still open");
    }),
  ]);

  await vi.advanceTimersByTimeAsync(1000);
  expect(await closing).toBe("closed");
  expect(asked.map(({ signal }) => signal.aborted)).toEqual([true]);
});
