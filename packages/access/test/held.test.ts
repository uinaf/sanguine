import { expect, test } from "vite-plus/test";

import { holdPass, tellSeldom } from "../src/inside.ts";
import { ada, otherSecret, secret, signByHand } from "./by-hand.ts";
import { newClock, settle, type TestClock } from "./clock.ts";

const second = 1000;
const planner = { sub: "planner", name: "Planner" };

function hold(clock: TestClock = newClock(), watches = true) {
  const heard: Array<string> = [];
  const ended = { at: 0 };

  const held = holdPass({
    ...{ clock, watches, endedAt: () => ended.at },
    at: { secrets: [secret], canvas: "plan" },
    ask: () => {
      heard.push("ask");
    },
    end: (why) => {
      heard.push(why);
    },
    report: ({ message, cause }) => {
      heard.push(`${message}: ${String(cause)}`);
    },
  });

  return { clock, heard, ended, held };
}

const open = (position = 7) => ({ history: "h1", position: () => position });

const passAt = (
  { now }: TestClock,
  lasts: number,
  claims: Partial<typeof ada> & { act?: typeof planner } = {},
) => {
  const iat = now() / second;

  return signByHand({ ...ada, iat, exp: iat + lasts, ...claims });
};

test("before the first pass, nothing is allowed and nobody waits", async () => {
  const { clock, heard, held } = hold();

  held.look();
  expect(held.may("join")).toBe("pass_needed");
  expect([heard, clock.sleeping()]).toEqual([[], 0]);
});

test("the page is asked a minute before the end, and the connection ends with the pass", async () => {
  const { clock, heard, held } = hold();

  expect(await held.take(passAt(clock, 600))).toMatchObject({ person: { id: "ada" } });
  expect([held.may("edit"), held.may("approve")]).toEqual(["yes", "not_allowed"]);

  await clock.pass(540 * second - 1);
  expect(heard).toEqual([]);
  await clock.pass(1);
  expect(heard).toEqual(["ask"]);
  await clock.pass(60 * second - 1);
  expect([held.may("edit"), ...heard]).toEqual(["yes", "ask"]);
  await clock.pass(1);
  expect([held.may("edit"), ...heard]).toEqual(["pass_needed", "ask", "ended"]);
  expect(held.current()).toBeUndefined();
  expect(clock.sleeping()).toBe(0);
});

test("for a pass of 40 seconds the page is asked after 20", async () => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 40));
  await clock.pass(20 * second - 1);
  expect(heard).toEqual([]);
  await clock.pass(1);
  expect(heard).toEqual(["ask"]);
});

test("a new pass goes on in the same connection, and its permissions count at once", async () => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 600));
  await clock.pass(550 * second);
  expect(await held.take(passAt(clock, 600, { scope: "view" }))).toBeDefined();
  expect([held.may("read"), held.may("edit")]).toEqual(["yes", "not_allowed"]);
  expect(clock.sleeping(), "nobody waits for the old end").toBe(1);
  await clock.pass(539 * second);
  expect(heard).toEqual(["ask"]);
  await clock.pass(second);
  expect(heard).toEqual(["ask", "ask"]);
});

test("while a new pass is read, the old one counts", async () => {
  const { clock, held } = hold();

  expect(held.current()).toBeUndefined();
  await held.take(passAt(clock, 600, { position: 0 }));

  const taking = held.take(passAt(clock, 600, { scope: "view", position: 7 }));

  expect(held.current()?.position).toBe(0);
  expect(held.current()?.can.has("edit")).toBe(true);
  expect(held.may("edit")).toBe("yes");
  await taking;
  expect(held.current()?.position).toBe(7);
  expect(held.current()?.can.has("edit")).toBe(false);
  expect(held.may("edit")).toBe("not_allowed");
  held.leave();
  expect(held.current()).toBeUndefined();
});

test.each([
  ["another person", { sub: "ben" }, "somebody_else"],
  ["an agent of the same person", { act: planner }, "somebody_else"],
  ["another canvas", { canvas: "plan2" }, "other_canvas"],
  ["the history before a restore", { history: "h0" }, "other_history"],
])("a new pass for %s ends the connection", async (_name, claims, why) => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 600));
  held.enter(open());
  expect(await held.take(passAt(clock, 600, claims))).toBeUndefined();
  expect([held.may("read"), ...heard, clock.sleeping()]).toEqual(["pass_needed", why, 0]);
});

test.each([
  ["of an earlier history", { history: "h0" }, "other_history"],
  ["from a position that the canvas has not reached", { position: 8 }, "ahead"],
])("a pass %s ends as soon as the canvas is open", async (_name, claims, why) => {
  const { clock, heard, held } = hold();

  expect(await held.take(passAt(clock, 600, claims))).toBeDefined();
  expect(held.enter(open())).toBe(false);
  expect([held.may("read"), ...heard]).toEqual(["pass_needed", why]);
});

test("without a timer the pass ends as punctually, and the page is asked at the next message", async () => {
  const { clock, heard, held } = hold(newClock(), false);

  await held.take(passAt(clock, 600));
  expect(held.enter(open())).toBe(true);
  expect(clock.sleeping()).toBe(0);
  await clock.pass(540 * second);
  expect(heard).toEqual([]);
  expect([held.may("read"), held.may("read"), ...heard]).toEqual(["yes", "yes", "ask"]);
  await clock.pass(60 * second);
  expect([held.may("read"), held.may("read"), ...heard]).toEqual([
    ...["pass_needed", "pass_needed"],
    ...["ask", "ended"],
  ]);
});

const isGood = ({ clock, held }: ReturnType<typeof hold>): boolean => held.isGood(clock.now());

test("without a timer, the check of each message asks for a new pass and ends the old one in time", async () => {
  const here = hold(newClock(), false);
  const { clock, heard, held } = here;

  expect(isGood(here)).toBe(false);
  await held.take(passAt(clock, 600));
  held.enter(open());
  await clock.pass(540 * second - 1);
  expect([isGood(here), ...heard]).toEqual([true]);
  await clock.pass(1);
  expect([isGood(here), isGood(here), ...heard]).toEqual([true, true, "ask"]);
  await clock.pass(60 * second - 1);
  expect([isGood(here), ...heard]).toEqual([true, "ask"]);
  await clock.pass(1);
  expect([isGood(here), isGood(here), ...heard]).toEqual([false, false, "ask", "ended"]);
});

test.each<[string, string, (here: ReturnType<typeof hold>) => Promise<void>]>([
  [
    "a new pass that ends earlier",
    "ended",
    async ({ clock, held }) => {
      await held.take(passAt(clock, 20));
      await clock.pass(20 * second);
    },
  ],
  [
    "a new pass for somebody else",
    "somebody_else",
    async ({ clock, held }) => {
      await held.take(passAt(clock, 600, { sub: "ben" }));
    },
  ],
  [
    "a removal before the next timer or explicit look",
    "outdated",
    async ({ ended }) => {
      ended.at = 8;
    },
  ],
  [
    "an entry that ends passes",
    "outdated",
    async ({ ended, held }) => {
      ended.at = 8;
      held.look();
    },
  ],
  [
    "the canvas that opens with another history",
    "other_history",
    async ({ held }) => {
      held.enter({ ...open(), history: "h2" });
    },
  ],
  [
    "the canvas that opens behind the pass",
    "ahead",
    async ({ held }) => {
      held.enter(open(6));
    },
  ],
  [
    "a page that leaves",
    "",
    async ({ held }) => {
      held.leave();
    },
  ],
  [
    "a clock that goes back and then on past the end",
    "ended",
    async ({ clock, held }) => {
      clock.jump(-300 * second);
      held.isGood(clock.now());
      clock.jump(900 * second);
    },
  ],
])(
  "%s counts at the next message, also when the last one was just checked",
  async (_, why, changes) => {
    const here = hold(newClock(), false);

    await here.held.take(passAt(here.clock, 600));
    expect(isGood(here)).toBe(true);
    await changes(here);
    expect(isGood(here)).toBe(false);
    expect(here.heard.filter((each) => each !== "ask")).toEqual(why === "" ? [] : [why]);
  },
);

test("without a pass nothing is good, whatever the clock says", () => {
  const { held } = hold();

  held.leave();
  expect([held.isGood(-1), held.isGood(Number.NaN), held.isGood(0)]).toEqual([false, false, false]);
});

test("a new pass is asked for in its own time, and not in the one of the old pass", async () => {
  const here = hold(newClock(), false);
  const { clock, heard, held } = here;

  await held.take(passAt(clock, 600));
  expect(isGood(here)).toBe(true);
  await held.take(passAt(clock, 40));
  await clock.pass(20 * second);
  expect([isGood(here), ...heard]).toEqual([true, "ask"]);
});

test("a pass that somebody else signed is never taken, and neither is a good one after it", async () => {
  const { clock, heard, held } = hold();

  expect(await held.take(signByHand(ada, undefined, otherSecret))).toBeUndefined();
  expect(await held.take(passAt(clock, 600))).toBeUndefined();
  expect([held.may("join"), ...heard]).toEqual(["pass_needed", "not_ours"]);
});

test("a page that sends a second pass while the first is read is cut off", async () => {
  const { clock, heard, held } = hold();
  const both = [held.take(passAt(clock, 600)), held.take(passAt(clock, 600))];

  expect(await Promise.all(both)).toEqual([undefined, undefined]);
  expect([held.may("join"), ...heard]).toEqual(["pass_needed", "two_at_once"]);
});

test("an entry that ends passes ends a quiet connection, and an older pass brings nobody back", async () => {
  const { clock, heard, ended, held } = hold();

  await held.take(passAt(clock, 600));
  ended.at = 7;
  held.look();
  expect(heard).toEqual([]);
  ended.at = 8;
  expect(held.may("read"), "also before anybody looks").toBe("pass_needed");
  held.look();
  expect(heard).toEqual(["outdated"]);

  const again = hold();

  again.ended.at = 8;
  expect(await again.held.take(passAt(clock, 600))).toBeUndefined();
  expect(again.heard).toEqual(["outdated"]);

  const fresh = hold();

  fresh.ended.at = 8;
  expect(await fresh.held.take(passAt(clock, 600, { position: 8 }))).toBeDefined();
});

test("a pass that is read when the connection is gone changes nothing", async () => {
  const { clock, heard, held } = hold();
  const taking = held.take(passAt(clock, 600));

  held.leave();
  expect(await taking).toBeUndefined();
  await clock.pass(3600 * second);
  expect([held.may("join"), ...heard, clock.sleeping()]).toEqual(["pass_needed", 0]);
});

test("after a sleep of the computer, the first question finds the end", async () => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 600));
  clock.jump(600 * second);
  expect([held.may("read"), ...heard]).toEqual(["pass_needed", "ended"]);
});

test("a clock that was set back does not end a pass early", async () => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 600));
  clock.jump(-100 * second);
  await clock.pass(600 * second);
  expect([held.may("read"), ...heard]).toEqual(["yes"]);
  await clock.pass(40 * second);
  expect([held.may("read"), ...heard]).toEqual(["yes", "ask"]);
  await clock.pass(60 * second);
  expect([held.may("read"), ...heard]).toEqual(["pass_needed", "ask", "ended"]);
});

test("a clock that fails ends the connection, and the operator hears it", async () => {
  const broken = { ...newClock(), sleep: () => Promise.reject(new Error("no timer is left")) };
  const { heard, held } = hold(broken);

  await held.take(passAt(broken, 600));
  await settle();
  expect(heard).toEqual([
    "nobody watches the end of a pass, so its connection ends: Error: no timer is left",
    "ended",
  ]);
  expect(held.may("read")).toBe("pass_needed");
});

test("a timer that rejects when it is cancelled does not end the renewed connection", async () => {
  const plain = newClock();

  const clock: TestClock = {
    ...plain,
    sleep: async (ms, stopped) => {
      await plain.sleep(ms, stopped);
      stopped.throwIfAborted();
    },
  };

  const { heard, held } = hold(clock);

  await held.take(passAt(clock, 600));
  await held.take(passAt(clock, 600));
  await settle();
  expect([held.may("edit"), ...heard]).toEqual(["yes"]);
  held.leave();
  await settle();
  expect(heard).toEqual([]);
});

const fail = () => {
  throw new Error("the socket is gone");
};

test("a server that fails to ask or to end is reported, and the pass still ends", async () => {
  const clock = newClock();
  const heard: Array<string> = [];

  const held = holdPass({
    ...{ clock, watches: true, endedAt: () => 0, ask: fail, end: fail },
    at: { secrets: [secret], canvas: "plan" },
    report: ({ cause }) => {
      heard.push(String(cause));
    },
  });

  await held.take(passAt(clock, 600));
  await clock.pass(540 * second);
  expect([held.may("edit"), heard.length]).toEqual(["yes", 1]);
  await clock.pass(60 * second);
  expect(held.may("edit")).toBe("pass_needed");
  expect(heard).toEqual(["Error: the socket is gone", "Error: the socket is gone"]);
});

test("nobody is asked for a new pass when the old one has already ended", async () => {
  const { clock, heard, held } = hold();

  await held.take(passAt(clock, 600));
  await clock.pass(601 * second);
  expect(heard).toEqual(["ended"]);
});

test("the operator hears each reason once a minute", () => {
  const clock = newClock();
  const heard: Array<string> = [];

  const tell = tellSeldom<string>(clock, (reason) => {
    heard.push(reason);
  });

  for (const reason of ["ended", "ended", "not_ours"]) {
    tell(reason);
  }

  clock.jump(60 * second - 1);
  tell("ended");
  expect(heard).toEqual(["ended", "not_ours"]);
  clock.jump(1);
  tell("ended");
  expect(heard).toEqual(["ended", "not_ours", "ended"]);
});

function newDice(seed: number) {
  let state = seed;

  return (sides: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7f_ff_ff_ff;

    return (state >> 8) % sides;
  };
}

type Known = {
  isOver: boolean;
  pass?: { until: number; position: number; canEdit: boolean };
};

async function play(seed: number): Promise<void> {
  const dice = newDice(seed);
  const { clock, heard, ended, held } = hold();
  const known: Known = { isOver: false };

  const steps = [
    async () => {
      await clock.pass(dice(400) * second);
    },
    async () => {
      const [lasts, position] = [1 + dice(600), dice(12)];
      const [isOther, canEdit] = [dice(8) === 0, dice(2) === 0];

      await held.take(
        passAt(clock, lasts, {
          ...{ position, scope: canEdit ? "view edit" : "view" },
          canvas: isOther ? "plan2" : "plan",
        }),
      );

      known.isOver ||= isOther;
      known.pass = { until: clock.now() + lasts * second, position, canEdit };
    },
    async () => {
      ended.at += dice(3);
      held.look();
    },
    async () => {
      clock.jump((dice(500) - 250) * second);
    },
  ];

  for (let step = 0; step < 12; step += 1) {
    await steps[dice(steps.length)]?.();

    const { pass } = known;

    known.isOver ||= pass !== undefined && (clock.now() >= pass.until || pass.position < ended.at);

    const isStillGood = pass !== undefined && !known.isOver;

    expect(held.isGood(clock.now()), `seed ${seed}, step ${step}`).toBe(isStillGood);

    const reading = isStillGood ? "yes" : "pass_needed";
    const editing = isStillGood && !pass.canEdit ? "not_allowed" : reading;

    expect([held.may("read"), held.may("edit")], `seed ${seed}, step ${step}`).toEqual([
      reading,
      editing,
    ]);
    expect(heard.filter((each) => each !== "ask").length, `ends of seed ${seed}`).toBe(
      known.isOver ? 1 : 0,
    );
    expect(clock.sleeping(), `sleepers of seed ${seed}`).toBe(isStillGood ? 1 : 0);
  }
}

test("in 2,000 random stories, each answer is the one of the newest good pass", async () => {
  for (let seed = 1; seed <= 2000; seed += 1) {
    await play(seed);
  }
});
