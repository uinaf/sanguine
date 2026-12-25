import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { create, edit, remove, set } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import {
  becomes,
  hears,
  joined,
  openWorld,
  passUntil,
  pauses,
  settle,
  type Tab,
  trappingCore,
  type World,
} from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const wrong = edit("A1/x", "ann", [remove("none")]);
const tooLarge: Answer = { tag: "failed", reason: "too_large" };

const wrongOf = (number: number) => edit(`A${number}/x`, "ann", [remove("none")]);

const refusalsIn = ({ heard }: Tab): Array<string> => heard.filter((line) => /refused/u.test(line));

type Refusal = { reason: string; start: () => Promise<{ here: World; ann: Tab }> };

const refused: Array<Refusal> = [
  {
    reason: "objectMissing",
    start: async () => {
      const here = openWorld();

      return { here, ann: await joined(here, "A") };
    },
  },
  {
    reason: "tooLarge",
    start: async () => {
      const here = openWorld();

      here.answer(async () => tooLarge);

      return { here, ann: await joined(here, "A") };
    },
  },
  {
    reason: "trapped",
    start: async () => {
      const here = openWorld({ openCore: () => trappingCore((kind) => kind.case === "decide") });
      const first = await joined(here, "A");

      first.edit(card);
      await hears(first, "reconnect");

      return { here, ann: await joined(here, "A") };
    },
  },
];

const editFor = (reason: string) => (reason === "objectMissing" ? wrong : card);

test.each(refused)(
  "refused $reason leaves only after the journal has said that the claim holds",
  async ({ reason, start }) => {
    const { here, ann } = await start();
    const said = Promise.withResolvers<undefined>();

    here.confirm(async (really) => {
      await said.promise;

      return really();
    });
    ann.edit(editFor(reason));
    await becomes(here.questions, 1);
    await settle();
    ann.say({ case: "ping", value: {} });
    await hears(ann, "pong");
    expect(ann.heard, "before the answer").toEqual(["welcome ann as A at 0", "pong"]);
    said.resolve(undefined);
    await hears(ann, `A1 refused ${reason}`);
    expect(refusalsIn(ann)).toEqual([`A1 refused ${reason}`]);
  },
);

test.each(refused)(
  "a room that lost its claim does not say refused $reason, also not again",
  async ({ reason, start }) => {
    const { here, ann } = await start();

    ann.edit(editFor(reason));
    await hears(ann, `A1 refused ${reason}`);
    await here.journal.claim("canvas");
    ann.edit(editFor(reason));
    await hears(ann, "reconnect");
    expect(ann.heard).toEqual(["welcome ann as A at 0", `A1 refused ${reason}`, "reconnect"]);
    expect(ann.connection()).toBe("closed");
  },
);

test("the room asks again until the journal answers, and says refused once", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.confirm((really) => {
    if (here.questions() === 1) {
      return new Promise(() => {});
    }

    return here.questions() < 12 ? Promise.reject(new Error("no connection")) : really();
  });
  ann.edit(wrong);
  await pauses(here, ann);
  here.clock.pass(patience.answerMs);
  await becomes(() => here.clock.sleeping(), [patience.betweenMs]);
  await passUntil(here, ann, "A1 refused objectMissing");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "A1 refused objectMissing"]);
  expect(here.questions()).toBe(12);
});

test("a server that closes asks no more", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.confirm(() => Promise.reject(new Error("no connection")));
  ann.edit(wrong);
  await pauses(here, ann);
  expect(here.clock.sleeping(), "the wait before the next question").toEqual([patience.betweenMs]);
  here.rooms.close();
  await settle();
  expect(here.clock.sleeping()).toEqual([]);
  expect(here.questions()).toBe(1);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test("one question is enough for all refusals of a group", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await first.promise;

    return really();
  });

  for (let number = 1; number <= 257; number += 1) {
    ann.edit(wrongOf(number));
  }

  first.resolve(undefined);
  await hears(ann, "A257 refused objectMissing");
  expect(refusalsIn(ann)).toHaveLength(257);
  expect(here.questions(), "one for the first edit, and one for the 256 that came meanwhile").toBe(
    2,
  );
});

test("a stored edit of the same group answers the question", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await first.promise;

    return really(batch);
  });
  ann.edit(card);
  ann.edit(wrongOf(2));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 1)]));
  first.resolve(undefined);
  await hears(ann, "A3 saved");
  expect(refusalsIn(ann)).toEqual(["A2 refused objectMissing"]);
  expect(here.questions()).toBe(0);
});

test("an edit that is too large is not refused when an earlier answer was lost", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async (batch, really) => {
    if (here.batches.length > 1) {
      return tooLarge;
    }

    await really(batch);
    throw new Error("the connection was cut");
  });
  ann.edit(card);
  await passUntil(here, ann, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);

  const again = await joined(here, "A");

  again.edit(card);
  await hears(again, "A1 saved");
  expect(again.savedAt).toEqual(["A1 at 1"]);
});

test("a client that came back while the room asked hears refused only after a new question", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const answers = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()];

  here.confirm(async (really) => {
    await answers[here.questions() - 1]?.promise;

    return really();
  });
  ann.edit(wrong);
  await becomes(here.questions, 1);

  const again = await joined(here, "A");

  again.edit(wrong);
  answers[0]?.resolve(undefined);
  await becomes(here.questions, 2);
  await settle();
  expect(again.heard, "after the answer to the first question").toEqual(["welcome ann as A at 0"]);
  answers[1]?.resolve(undefined);
  await hears(again, "A1 refused objectMissing");
  expect(refusalsIn(ann)).toEqual([]);
});

test("in a flood of refused edits, the edit of somebody else waits for one question at most", async () => {
  const here = openWorld();
  const bot = await joined(here, "A", { author: "bot" });
  const ann = await joined(here, "B");
  const gates: Array<() => void> = [];

  here.confirm(async (really) => {
    await new Promise<void>((resolve) => {
      gates.push(resolve);
    });

    return really();
  });

  let number = 1;

  const flood = () => {
    for (let count = 0; count < 100; count += 1) {
      bot.edit(edit(`A${number}/x`, "bot", [remove("none")]));
      number += 1;
    }
  };

  flood();
  await becomes(() => gates.length, 1);
  flood();
  ann.edit(edit("B1/x", "ann", [create("card")]));
  flood();
  gates[0]?.();
  await hears(ann, "B1 saved");
  expect(here.questions(), "questions before the edit was saved").toBeLessThanOrEqual(2);
});
