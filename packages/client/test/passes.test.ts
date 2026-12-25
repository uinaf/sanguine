import { expect, test } from "vite-plus/test";

import { newClock, settle } from "../../room/test/harness.ts";
import { asking } from "../src/budget.ts";
import { openPasses, type Turns } from "../src/passes.ts";

const seconds = 1000;

const passFor = (lifeSeconds: number, name = "x"): string =>
  `h.${btoa(JSON.stringify({ iat: 1000, exp: 1000 + lifeSeconds, name })).replaceAll("=", "")}.s`;

type Call = PromiseWithResolvers<string | null>;

function newOrigin() {
  const listeners = new Set<(pauseMs: number) => void>();
  let last: Promise<void> = Promise.resolve();

  return {
    turns: (): Turns => {
      let own: ((pauseMs: number) => void) | undefined;

      return {
        take: async (stopped) => {
          const before = last;
          const over = Promise.withResolvers<void>();

          last = before.then(() => over.promise);
          stopped.addEventListener("abort", () => {
            over.resolve();
          });
          await before;

          return over.resolve;
        },
        tell: (pauseMs) => {
          for (const listener of listeners) {
            if (listener !== own) {
              listener(pauseMs);
            }
          }
        },
        hear: (listener) => {
          own = listener;
          listeners.add(listener);
        },
        close: () => {},
      };
    },
  };
}

function openTab(turns?: Turns, clock = newClock()) {
  const calls: Array<Call> = [];
  const problems: Array<Error> = [];

  const passes = openPasses({
    ...{ turns, clock, random: () => 1 },
    getPass: () => {
      const call = Promise.withResolvers<string | null>();

      calls.push(call);

      return call.promise;
    },
    report: (problem) => {
      problems.push(problem);
    },
  });

  return {
    ...{ passes, calls, clock, problems },
    after: async (ms: number) => {
      clock.pass(ms);
      await settle();
    },
  };
}

test("everybody who waits shares one call, and the pass counts for half of its life", async () => {
  const { passes, calls, after } = openTab();
  const [one, two] = [passes.next(), passes.next()];

  await settle();
  expect(calls).toHaveLength(1);
  calls[0]?.resolve(passFor(600));

  const grant = await one;

  expect(grant).toEqual({ pass: passFor(600) });
  expect(await two).toBe(grant);
  await after(300 * seconds - 1);
  expect(passes.held()).toBe(grant);
  expect(await passes.next(), "for a new connection").toBe(grant);
  await after(1);
  expect(passes.held()).toBeUndefined();
  expect(calls).toHaveLength(1);
});

test("a pass whose life nobody can read serves once", async () => {
  const { passes, calls } = openTab();
  const next = passes.next();

  await settle();
  calls[0]?.resolve("a pass of another kind");
  expect(await next).toEqual({ pass: "a pass of another kind" });
  expect(passes.held()).toBeUndefined();
});

test("a backend that is away is asked with growing pauses, and reported once", async () => {
  const { passes, calls, problems, after } = openTab();
  const next = passes.next();

  for (const pauseMs of [1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]) {
    await settle();

    const before = calls.length;

    calls.at(-1)?.reject(new Error("no network"));
    await settle();
    expect(passes.state()).toBe("away");
    await after(pauseMs - 1);
    expect(calls, `just before ${pauseMs} ms`).toHaveLength(before);
    await after(1);
    expect(calls, `after ${pauseMs} ms`).toHaveLength(before + 1);
  }

  expect(problems.map(({ cause }) => String(cause))).toEqual(["Error: no network"]);
  calls.at(-1)?.resolve(passFor(600));
  expect(await next).toEqual({ pass: passFor(600) });
  expect(passes.state()).toBe("fine");
});

test("a pass that comes after 30 seconds is taken, when there is none by then", async () => {
  const { passes, calls, after } = openTab();
  const next = passes.next();

  await settle();
  await after(asking.answerMs);
  expect(passes.state()).toBe("away");
  await after(500);
  calls[0]?.resolve(passFor(600, "late"));
  expect(await next).toEqual({ pass: passFor(600, "late") });
  expect(passes.state()).toBe("fine");
  await after(asking.longestPauseMs);
  expect(calls, "nobody asks again").toHaveLength(1);
});

test("a tab whose call never ends holds up another one for two seconds only", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const [slow, other] = [openTab(origin.turns(), clock), openTab(origin.turns(), clock)];

  void slow.passes.next();
  await settle();

  const next = other.passes.next();

  await settle();
  expect([slow.calls.length, other.calls.length]).toEqual([1, 0]);
  await other.after(asking.turnMs);
  expect(other.calls).toHaveLength(1);
  other.calls[0]?.resolve(passFor(600));
  expect(await next).toEqual({ pass: passFor(600) });
});

test("tabs of one origin wait together, and go on together", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const [one, two] = [openTab(origin.turns(), clock), openTab(origin.turns(), clock)];
  const [first, second] = [one.passes.next(), two.passes.next()];

  await settle();
  one.calls[0]?.reject(new Error("no network"));
  await settle();
  await one.after(999);
  expect([one.calls.length, two.calls.length], "both wait").toEqual([1, 0]);
  await one.after(1);
  expect([one.calls.length, two.calls.length], "one after the other").toEqual([2, 0]);
  one.calls[1]?.resolve(passFor(600, "one"));
  expect(await first).toEqual({ pass: passFor(600, "one") });
  await settle();
  two.calls[0]?.resolve(passFor(600, "two"));
  expect(await second).toEqual({ pass: passFor(600, "two") });
});

test("a pass that ends soon does not wait for the pause of another tab", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const [away, other] = [origin.turns(), openTab(origin.turns(), clock)];
  const next = other.passes.next();

  await settle();
  other.calls[0]?.resolve(passFor(600));

  const used = await next;

  if (used === undefined) {
    throw new Error("there is no pass");
  }

  away.tell(asking.longestPauseMs);

  const newer = other.passes.renew(used);

  await other.after(asking.warnedMs / 4);
  expect(other.calls).toHaveLength(2);
  other.calls[1]?.resolve(passFor(600, "newer"));
  expect(await newer).toEqual({ pass: passFor(600, "newer") });
  expect(await other.passes.renew(used), "for a second connection").toBe(await newer);
  expect(other.calls).toHaveLength(2);
});

test("a server that takes no pass is not asked without a pause, also when each is the same", async () => {
  const { passes, calls, problems, after } = openTab();

  for (const pauseMs of [0, 1000, 2000, 4000]) {
    const next = passes.next();

    await settle();

    const before = calls.length;

    if (pauseMs > 0) {
      await after(pauseMs - 1);
      expect(calls, `just before ${pauseMs} ms`).toHaveLength(before);
      await after(1);
      expect(calls, `after ${pauseMs} ms`).toHaveLength(before + 1);
    }

    calls.at(-1)?.resolve(passFor(600));

    const grant = await next;

    if (grant === undefined) {
      throw new Error("there is no pass");
    }

    passes.refused(grant);
    passes.refused(grant);

    if (pauseMs === 0) {
      const again = passes.next();

      await settle();
      expect(calls, "at once after the first").toHaveLength(2);
      calls[1]?.resolve(passFor(600));

      const second = await again;

      if (second !== undefined) {
        passes.refused(second);
      }
    }
  }

  expect(problems.map(({ cause }) => String(cause))).toEqual([
    "NoPass: the server took none of the last passes of the app",
  ]);
});

test("a pass that was taken and has ended is no refusal", async () => {
  const { passes, calls } = openTab();

  for (const round of [1, 2, 3]) {
    const next = passes.next();

    await settle();
    expect(calls).toHaveLength(round);
    calls.at(-1)?.resolve(passFor(600));

    const grant = await next;

    if (grant === undefined) {
      throw new Error("there is no pass");
    }

    passes.taken(grant);
    passes.refused(grant);
  }

  const next = passes.next();

  await settle();
  calls.at(-1)?.resolve(passFor(600));

  const grant = await next;

  if (grant !== undefined) {
    passes.refused(grant);
  }

  expect(passes.state(), "after the first refusal").toBe("fine");
});

test("somebody without access is not asked for again", async () => {
  const { passes, calls } = openTab();
  const states: Array<string> = [];

  passes.subscribe(() => {
    states.push(passes.state());
  });

  const next = passes.next();

  await settle();
  calls[0]?.resolve(null);
  expect(await next).toBeUndefined();
  expect(await passes.next()).toBeUndefined();
  expect(states).toEqual(["no_access"]);
  expect(calls).toHaveLength(1);
});

test("a closed page asks nobody, and leaves no timer", async () => {
  const { passes, calls, clock, after } = openTab();
  const next = passes.next();

  await settle();
  calls[0]?.reject(new Error("no network"));
  await settle();
  passes.close();
  expect(await next).toBeUndefined();
  await after(asking.longestPauseMs);
  expect(calls).toHaveLength(1);
  expect(clock.sleeping()).toEqual([]);
});
