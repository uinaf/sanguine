import { setImmediate } from "node:timers/promises";

import type { Core } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import { decodeCoreInput, encodeCoreInput } from "../../core/gen/core.ts";
import {
  asks,
  create,
  edit,
  endRun,
  newCore,
  remove,
  set,
  startRun,
} from "../../core/test/words.ts";
import { limits, unusedMs } from "../src/budget.ts";
import {
  becomes,
  hears,
  joined,
  openWorld,
  passesMs,
  settle,
  type Tab,
  type World,
} from "./harness.ts";

const count = 40;
const numbers = Array.from({ length: count }, (_, index) => index + 2);
const wrong = (number: number) => edit(`A${number}/x`, "ann", [remove("gone")]);

type During = (here: World, ann: Tab) => void | Promise<void>;

async function backlog(prepare: During = () => {}) {
  const groups: Array<number> = [];
  let during: (() => void | Promise<void>) | undefined;
  let most = Infinity;
  let slowMs = 0;

  const openCore = async (): Promise<Core> => {
    const core = await newCore();

    return {
      ...core,
      step: (bytes) => {
        const input = decodeCoreInput(bytes);

        if (!input.ok || input.value.kind.case !== "decide") {
          return core.step(bytes);
        }

        const { value } = input.value.kind;
        const proposals = value.proposals.slice(0, most);
        const less = encodeCoreInput({ kind: { case: "decide", value: { ...value, proposals } } });

        groups.push(value.proposals.length);
        here.clock.pass(slowMs);

        return core.step(less.ok ? less.bytes : bytes);
      },
    };
  };

  const here = openWorld({
    openCore,
    nextTurn: async () => {
      await setImmediate();
      here.clock.pass(slowMs);

      if (groups.length >= 3 && during !== undefined) {
        const now = during;

        during = undefined;
        await now();
      }
    },
  });

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 }), create("other", { x: 0 })]));
  await hears(ann, "A1 saved");
  await prepare(here, ann);
  await settle();

  return {
    ...{ here, ann, groups },
    takes: (ms: number): void => {
      slowMs = ms;
    },
    sends: (editOf: (number: number) => ReturnType<typeof edit>, step?: During): void => {
      most = 1;
      groups.length = 0;
      during = step && (() => step(here, ann));

      for (const number of numbers) {
        ann.edit(editOf(number));
      }
    },
  };
}

const answersOf = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^A(?:[2-9]|\d\d) /u.test(line));

const allRefused = numbers.map((number) => `A${number} refused objectMissing`);

test.each([
  ["refused", wrong],
  ["saved", (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)])],
] as const)(
  "while many edits that are %s wait on one canvas, another canvas of the server goes on",
  async (_, editOf) => {
    let elsewhere: Tab | undefined;

    const { ann, groups, sends } = await backlog(async (here) => {
      elsewhere = await joined(here, "B", { author: "bob", canvas: "another canvas" });
    });

    const bob = elsewhere ?? expect.fail("Bob is not there");

    sends(editOf, () => {
      bob.edit(edit("B1/x", "bob", [create("card")]));
    });
    await hears(bob, "B1 saved");
    expect(groups.length, "the groups before Bob's answer").toBeLessThan(10);
    await becomes(() => answersOf(ann).length, count);
  },
);

test("after a short group, the room sends the core only a few edits more than it took", async () => {
  const { ann, groups, sends } = await backlog();

  sends(wrong);
  await becomes(() => answersOf(ann), allRefused);
  expect(groups.slice(0, 2)).toEqual([1, count - 1]);
  expect(Math.max(...groups.slice(2))).toBe(limits.growth);
});

test("single edits that the core takes do not make the next group larger", async () => {
  const { ann, groups, sends } = await backlog();
  const later = Array.from({ length: 20 }, (_, index) => count + 5 + index);

  sends(wrong);
  await becomes(() => answersOf(ann), allRefused);

  for (const number of [count + 2, count + 3, count + 4]) {
    ann.edit(wrong(number));
    await hears(ann, `A${number} refused objectMissing`);
  }

  groups.length = 0;
  later.forEach((number) => ann.edit(wrong(number)));
  await becomes(() => answersOf(ann).length, count + 3 + later.length);
  expect(Math.max(...groups)).toBe(limits.growth);
});

test.each([
  ["passes", ({ clock }: World) => clock.pass(limits.roundMs)],
  ["jumps back", ({ clock }: World) => clock.jump(clock.now() - 5 * limits.roundMs)],
] as const)("refusals wait a second at most when the clock %s", async (_, moves) => {
  const { here, ann, groups, sends } = await backlog();

  let before = 0;

  sends(wrong, () => {
    before = groups.length;
    moves(here);
  });
  await becomes(() => answersOf(ann).length > 0, true);
  expect(answersOf(ann), "the first answers").toEqual(allRefused.slice(0, before));
  await becomes(() => answersOf(ann), allRefused);
  expect(here.questions(), "one for each round").toBe(2);
});

test("every edit gets its answer when each group and each turn take a whole round", async () => {
  const { ann, groups, sends, takes } = await backlog();

  takes(limits.roundMs);
  sends(wrong);
  await becomes(() => answersOf(ann), allRefused);
  expect(groups.length).toBeGreaterThan(3);
});

test("a room that stops between two groups answers what it has decided, and nothing else", async () => {
  const { here, ann, groups, sends } = await backlog();
  const over = Promise.withResolvers<void>();

  let before = 0;

  sends(wrong, async () => {
    before = groups.length;
    void here.rooms.stop().then(over.resolve);
    await setImmediate();
  });
  await over.promise;
  expect(groups, "no group after the stop").toHaveLength(before);
  expect(answersOf(ann)).toEqual(allRefused.slice(0, before));
  expect(ann.heard.at(-1)).toBe("reconnect");
  expect(here.problems).toEqual([]);
});

test("nobody hears a refusal when another server takes the canvas between two groups", async () => {
  const { ann, sends } = await backlog();

  sends(wrong, async (here) => {
    await here.another();
  });
  await becomes(() => ann.heard.at(-1), "reconnect");
  await settle();
  expect(answersOf(ann)).toEqual([]);
});

test("a page that connects again between two groups gets each answer once, and only there", async () => {
  let again: Tab | undefined;

  const { here, ann, groups, sends } = await backlog();

  sends(wrong, async () => {
    ann.leaves();
    again = await joined(here, "A");

    for (const number of numbers) {
      again.edit(wrong(number));
    }
  });
  await becomes(() => again && answersOf(again).length >= count, true);
  await settle();
  expect(again && answersOf(again).toSorted()).toEqual(allRefused.toSorted());
  expect(answersOf(ann)).toEqual([]);
  expect(groups.length).toBeGreaterThan(3);
});

test("a page that leaves between two groups loses no edit that waits", async () => {
  const { here, ann, sends } = await backlog();

  sends(
    (number) =>
      number === count + 1 ? edit(`A${number}/x`, "ann", [set("card", "x", 7)]) : wrong(number),
    () => {
      ann.leaves();
    },
  );
  await becomes(() => here.batches.length, 2);
  await settle();

  const again = await joined(here, "A");

  again.edit(edit(`A${count + 1}/x`, "ann", [set("card", "x", 7)]));
  await hears(again, `A${count + 1} saved`);
  expect(here.batches, "it is stored once").toHaveLength(2);
});

test("a canvas that everybody left stays while a room gives others a turn, and leaves after it", async () => {
  const { here, ann, sends } = await backlog();
  const last = edit(`A${count + 1}/x`, "ann", [set("card", "x", 7)]);
  let inTheGap: string | undefined;

  sends(
    (number) => (number === count + 1 ? last : wrong(number)),
    async () => {
      ann.leaves();
      await passesMs(here, 2 * unusedMs);
      inTheGap = here.rooms.state("canvas");
    },
  );
  await becomes(() => here.batches.length, 2);
  expect(inTheGap, "two minutes later, between two groups").toBe("serving");
  await settle();
  expect(here.rooms.state("canvas"), "with all edits decided").toBe("serving");
  await passesMs(here, unusedMs);
  await becomes(() => here.rooms.state("canvas"), "closed");

  const again = await joined(here, "A");

  again.edit(last);
  await hears(again, `A${count + 1} saved`);
  expect(here.batches, "it is stored once").toHaveLength(2);
  expect(here.problems).toEqual([]);
});

test("an agent's edit behind the group hears of a hold from between two groups", async () => {
  let agent: Tab | undefined;

  const { ann, sends } = await backlog(async (here) => {
    agent = await joined(here, "B", { author: "bot for ann" });
    agent.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
    await hears(agent, "B1 saved");
  });

  const bot = agent ?? expect.fail("the agent is not there");

  sends(wrong, () => {
    ann.say({ case: "hold", value: { grab: 1, objectIds: ["other"], over: false } });
  });
  bot.edit(edit("B2/x", "bot 2/ann", [set("other", "x", 3)]));
  await becomes(() => bot.heard.some((line) => line.startsWith("B2 ")), true);
  expect(bot.heard.find((line) => line.startsWith("B2 "))).toMatch(
    /^B2 refused held: other by ann/u,
  );
});

test("a Stop from between two groups ends the run, and the agent's next edit is refused", async () => {
  let agent: Tab | undefined;

  const { here, ann, sends } = await backlog(async (world) => {
    agent = await joined(world, "B", { author: "bot for ann" });
    agent.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
    await hears(agent, "B1 saved");
  });

  const bot = agent ?? expect.fail("the agent is not there");

  sends(wrong, () => {
    ann.edit(asks(`A${count + 2}/x`, "ann", endRun(2, "stopped")));
    bot.edit(edit("B2/x", "bot 2/ann", [set("other", "x", 3)]));
  });
  await hears(ann, `A${count + 2} saved`);
  await becomes(() => bot.heard.some((line) => line.startsWith("B2 refused")), true);
  expect(answersOf(ann).filter((line) => line.includes("refused"))).toEqual(allRefused);
  expect(here.problems).toEqual([]);
});
