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
          let isGranted = false;

          stopped.addEventListener("abort", () => {
            if (!isGranted) {
              over.resolve();
            }
          });
          await before;
          isGranted = true;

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

function openTab(turns?: Turns, clock = newClock(), placeKeptMs?: number, random = () => 1) {
  const calls: Array<Call> = [];
  const problems: Array<Error> = [];

  const passes = openPasses({
    ...{ turns, clock, placeKeptMs, random },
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
  void passes.next();
  await settle();
  expect(calls, "for the next connection").toHaveLength(2);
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

async function granted(tab: ReturnType<typeof openTab>, name = "x") {
  const next = tab.passes.next();

  await settle();
  tab.calls.at(-1)?.resolve(passFor(600, name));

  return (await next) ?? expect.fail("there is no pass");
}

test.each(["before", "after"])(
  "a returning page can shorten a pause that another tab announces %s the loss",
  async (when) => {
    const origin = newOrigin();
    const other = origin.turns();
    const tab = openTab(origin.turns(), newClock(), 5000, () => 0);
    const first = await granted(tab);

    tab.passes.taken(first);
    await tab.after(300 * seconds);

    if (when === "before") {
      other.tell(asking.longestPauseMs);
    }

    tab.passes.lost?.(first);
    await tab.after(2000);

    if (when === "after") {
      other.tell(asking.longestPauseMs);
    }

    const next = tab.passes.next();

    await settle();
    await tab.after(2149);
    expect(tab.calls).toHaveLength(1);
    await tab.after(1);
    expect(tab.calls, "the other tab cannot use up the whole hold").toHaveLength(2);
    tab.calls[1]?.resolve(passFor(600, "new"));
    expect(await next).toEqual({ pass: passFor(600, "new") });
  },
);

test("a page back in the room has no early request left", async () => {
  const tab = openTab(undefined, newClock(), 10_000);
  const grant = await granted(tab);

  tab.passes.taken(grant);
  tab.passes.lost?.(grant);
  await tab.after(1500);
  const back = await granted(tab, "back");
  expect(back).not.toBe(grant);
  tab.passes.taken(back);

  const next = tab.passes.renew(back);

  await settle();

  for (const ms of [1000, 2000, 4000]) {
    tab.calls.at(-1)?.reject(new Error("away"));
    await settle();
    await tab.after(ms);
  }

  tab.calls.at(-1)?.reject(new Error("away"));
  await settle();
  await tab.after(7999);
  expect(tab.calls).toHaveLength(6);
  await tab.after(1);
  expect(tab.calls).toHaveLength(7);
  tab.calls.at(-1)?.resolve(passFor(600, "renewed"));
  expect(await next).toEqual({ pass: passFor(600, "renewed") });
});

test("a late loss on another connection leaves the newer pass and its timers alone", async () => {
  const tab = openTab(undefined, newClock(), 10_000);
  const first = await granted(tab);
  tab.passes.taken(first);

  const next = tab.passes.renew(first);

  await settle();
  tab.calls.at(-1)?.resolve(first.pass);
  const second = (await next) ?? expect.fail("there is no second pass");

  expect(second).not.toBe(first);
  tab.passes.taken(second);
  tab.passes.lost?.(first);
  expect(tab.passes.held()).toBe(second);
  expect(await tab.passes.next()).toBe(second);
  tab.passes.taken(second);
  await settle();
  expect(tab.calls).toHaveLength(2);
  expect(tab.clock.sleeping()).toEqual([300 * seconds]);
});

test("a return waits for a call already under way, even if that costs the place", async () => {
  const tab = openTab(undefined, newClock(), 10_000);
  const first = await granted(tab);
  tab.passes.taken(first);
  await tab.after(300 * seconds);
  tab.passes.lost?.(first);
  const next = tab.passes.next();

  await settle();
  await tab.after(10_001);
  expect(tab.calls).toHaveLength(2);
  tab.calls[1]?.reject(new Error("still offline"));
  await settle();
  await tab.after(999);
  expect(tab.calls).toHaveLength(2);
  await tab.after(1);
  expect(tab.calls).toHaveLength(3);
  tab.calls[2]?.resolve(passFor(600, "new"));
  expect(await next).toEqual({ pass: passFor(600, "new") });
});

test("a refusal ends the wait for the old place and all calls for a pass", async () => {
  const tab = openTab(undefined, newClock(), 10_000);
  const first = await granted(tab);
  tab.passes.taken(first);
  await tab.after(300 * seconds);
  tab.passes.lost?.(first);
  const next = tab.passes.next();

  await settle();
  tab.calls[1]?.resolve(null);
  expect(await next).toBeUndefined();
  tab.passes.lost?.(first);
  expect(tab.clock.sleeping()).toEqual([]);
  await tab.after(asking.longestPauseMs);
  expect(await tab.passes.next()).toBeUndefined();
  expect(tab.calls).toHaveLength(2);
  expect(tab.passes.state()).toBe("no_access");
});

test("two losses of a live connection can each shorten one pause", async () => {
  const origin = newOrigin();
  const other = origin.turns();
  const tab = openTab(origin.turns(), newClock(), 10_000);
  let used = await granted(tab);
  tab.passes.taken(used);

  for (const turn of [1, 2]) {
    await tab.after(300 * seconds);
    other.tell(asking.longestPauseMs);
    tab.passes.lost?.(used);
    const next = tab.passes.next();

    await tab.after(4000);
    tab.passes.lost?.(used);
    tab.passes.taken(used);
    await tab.after(4799);
    expect(tab.calls).toHaveLength(turn);
    await tab.after(1);
    expect(tab.calls).toHaveLength(turn + 1);
    const pass = passFor(600, `return ${turn}`);
    tab.calls.at(-1)?.resolve(pass);
    const grant = await next;
    expect(grant).toEqual({ pass });

    if (grant) {
      used = grant;
      tab.passes.taken(grant);
    }
  }
});

test.each([undefined, 0, -10, Infinity, Number.NaN, 10_000])(
  "closing a page with a place kept for %s ms leaves no timer",
  async (ms) => {
    const tab = openTab(undefined, newClock(), ms);
    const first = await granted(tab);

    tab.passes.taken(first);
    await tab.after(300 * seconds);
    tab.passes.lost?.(first);
    expect(tab.clock.sleeping()).toHaveLength(ms === 10_000 ? 1 : 0);
    tab.passes.close();
    await settle();
    expect(tab.clock.sleeping()).toEqual([]);
    await tab.after(asking.longestPauseMs);
    expect(tab.calls).toHaveLength(1);
  },
);

test("a second call that is still open when the first one answers does no harm", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const [tab, other] = [openTab(origin.turns(), clock), openTab(origin.turns(), clock)];
  const next = tab.passes.next();

  await settle();
  await tab.after(asking.answerMs);
  await tab.after(asking.firstPauseMs);
  expect(tab.calls).toHaveLength(2);
  tab.calls[0]?.resolve(passFor(600));
  expect(await next).toEqual({ pass: passFor(600) });
  await settle();
  void other.passes.next();
  await settle();
  expect(other.calls, "the turn is free").toHaveLength(1);
  await tab.after(asking.answerMs);
  expect(tab.passes.state()).toBe("fine");
  expect(tab.problems).toHaveLength(1);
});

test("a late pass is there at once, also while the page waits for its turn again", async () => {
  const origin = newOrigin();
  const tab = openTab(origin.turns());
  let got: unknown;

  void tab.passes.next().then((grant) => {
    got = grant;
  });
  await settle();
  await tab.after(asking.answerMs);
  await tab.after(asking.tellMs);
  await origin.turns().take(new AbortController().signal);
  await tab.after(asking.firstPauseMs - asking.tellMs);
  expect(tab.calls, "somebody else has the turn").toHaveLength(1);
  tab.calls[0]?.resolve(passFor(600));
  await settle();
  expect(got).toEqual({ pass: passFor(600) });
});

test("a page that closes while it waits for its turn asks nobody", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const [slow, tab] = [openTab(origin.turns(), clock), openTab(origin.turns(), clock)];

  void slow.passes.next();
  await settle();

  const next = tab.passes.next();

  await settle();
  tab.passes.close();
  slow.passes.close();
  expect(await next).toBeUndefined();
  await settle();
  expect(tab.calls).toEqual([]);
  expect(clock.sleeping()).toEqual([]);
});

test.each(["before", "after"])(
  "a pass that ends soon does not wait for a long pause that began %s it",
  async (when) => {
    const [origin, clock] = [newOrigin(), newClock()];
    const [away, tab] = [origin.turns(), openTab(origin.turns(), clock)];
    const used = await granted(tab);

    await tab.after(300 * seconds);

    if (when === "before") {
      away.tell(asking.longestPauseMs);
      void tab.passes.next();
      await settle();
    }

    void tab.passes.renew(used);
    await settle();

    if (when === "after") {
      tab.calls[1]?.reject(new Error("no network"));
      await settle();
      away.tell(asking.longestPauseMs);
    }

    const before = tab.calls.length;

    await tab.after(asking.warnedMs / 4 - 1);
    expect(tab.calls, "just before").toHaveLength(before);
    await tab.after(1);
    expect(tab.calls).toHaveLength(before + 1);
  },
);

test("failures of a renewal make no pause longer than the pass can bear, until it has ended", async () => {
  const tab = openTab();
  const used = await granted(tab);

  void tab.passes.renew(used);

  for (const pauseMs of [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000, 60_000, 60_000]) {
    await settle();

    const before = tab.calls.length;

    tab.calls.at(-1)?.reject(new Error("no network"));
    await settle();
    await tab.after(pauseMs - 1);
    expect(tab.calls, `just before ${pauseMs} ms`).toHaveLength(before);
    await tab.after(1);
    expect(tab.calls, `after ${pauseMs} ms`).toHaveLength(before + 1);
  }
});

test("an older pass that was taken once is no refusal when it ends after a newer one", async () => {
  const tab = openTab();
  const old = await granted(tab, "old");

  tab.passes.taken(old);

  const newer = tab.passes.renew(old);

  await settle();
  tab.calls.at(-1)?.resolve(passFor(600, "newer"));

  const second = (await newer) ?? expect.fail("there is no pass");

  tab.passes.taken(second);
  tab.passes.refused(old);
  tab.passes.refused(second);
  tab.passes.refused(await granted(tab, "third"));
  expect(tab.passes.state(), "after the first real refusal").toBe("fine");
  expect(tab.problems).toEqual([]);
});

test("a tab that gets a pass during a pause ends the pause of the others", async () => {
  const [origin, clock] = [newOrigin(), newClock()];
  const away = origin.turns();
  const [lucky, other] = [openTab(origin.turns(), clock), openTab(origin.turns(), clock)];
  const used = await granted(lucky);

  away.tell(asking.longestPauseMs);
  void other.passes.next();

  const newer = lucky.passes.renew(used);

  await settle();
  await lucky.after(asking.warnedMs / 4);
  lucky.calls.at(-1)?.resolve(passFor(600, "newer"));
  await newer;
  await settle();
  expect(other.calls).toHaveLength(1);
});
