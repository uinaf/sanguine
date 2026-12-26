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

const wrongOfBot = (number: number) => edit(`A${number}/x`, "bot", [remove("none")]);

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
    await here.another();

    const asked = here.questions();

    ann.edit(editFor(reason));
    await becomes(() => here.questions() - asked, 1);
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
  await becomes(
    () => [...refusalsIn(ann), ...here.clock.sleeping().map((ms) => `asks again in ${ms} ms`)],
    [`asks again in ${patience.betweenMs} ms`],
  );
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
  await here.stops();
  expect(here.clock.sleeping()).toEqual([]);

  const asked = here.questions();

  here.clock.pass(60_000);
  await settle();
  expect(here.questions()).toBe(asked);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test.each<[string, typeof card]>([
  ["a batch", card],
  ["a question", wrong],
])("a server that closes waits 5 seconds at most for the answer to %s", async (_, sent) => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(() => new Promise(() => {}));
  here.confirm(() => new Promise(() => {}));
  ann.edit(sent);
  await pauses(here, ann);
  expect(here.clock.sleeping(), "the longest wait for an answer").toEqual([patience.answerMs]);

  const before = here.clock.now();

  await here.stops();
  expect(here.clock.now() - before).toBe(patience.answerMs);
  expect(here.clock.sleeping()).toEqual([]);
});

async function askForRefusals(here: World): Promise<ReadonlyArray<Tab>> {
  const names = Array.from("ABCDEFGHIJ", (letter) => `P${letter}`);
  const tabs = await Promise.all(names.map((name) => joined(here, name, { author: "bot" })));

  for (const [index, tab] of tabs.entries()) {
    for (let number = 1; number <= 60; number += 1) {
      tab.edit(edit(`${names[index]}${number}/x`, "bot", [remove("none")]));
    }
  }

  return tabs;
}

test("one question is enough for all refusals that wait, also in several groups", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await first.promise;

    return really();
  });

  ann.edit(wrong);
  await becomes(here.questions, 1);

  const tabs = await askForRefusals(here);

  await settle();
  first.resolve(undefined);
  await becomes(() => tabs.flatMap(refusalsIn).length, 600);
  expect(here.questions(), "one for the first edit, and one for all that came meanwhile").toBe(2);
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

test.each<[string, (here: World, wait: Promise<undefined>) => Promise<void>]>([
  [
    "the question about the first one is open",
    async (here, wait) => {
      here.confirm(async (really) => {
        await wait;

        return really();
      });
    },
  ],
  [
    "all of them wait behind the batch of somebody else",
    async (here, wait) => {
      const bo = await joined(here, "B", { author: "bo" });

      here.answer(async (batch, really) => {
        await wait;

        return really(batch);
      });
      bo.edit(edit("B1/x", "bo", [create("another")]));
      await becomes(() => here.batches.length, 1);
    },
  ],
])("a page that comes again keeps the order of its edits while %s", async (_, holds) => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const said = Promise.withResolvers<undefined>();

  const sent = [
    edit("A1/x", "ann", [remove("card")]),
    edit("A2/x", "ann", [create("card")]),
    edit("A3/x", "ann", [create("card")]),
  ];

  await holds(here, said.promise);

  for (const each of sent) {
    ann.edit(each);
    await settle();
  }

  const again = await joined(here, "A");

  for (const each of sent) {
    again.edit(each);
  }

  await settle();
  said.resolve(undefined);
  await hears(again, "A2 saved");
  await hears(again, "A1 refused objectMissing");
  await hears(again, "A3 refused objectExists");
});

test("an edit behind 600 refused ones is saved after one question", async () => {
  const here = openWorld();
  const bot = await joined(here, "A", { author: "bot" });
  const ann = await joined(here, "B");
  const first = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await first.promise;

    return really();
  });

  bot.edit(wrongOfBot(1));
  await becomes(here.questions, 1);

  const tabs = await askForRefusals(here);

  await settle();
  ann.edit(edit("B1/x", "ann", [create("card")]));
  first.resolve(undefined);
  await hears(ann, "B1 saved");
  await becomes(() => tabs.flatMap(refusalsIn).length, 600);
  expect(here.questions()).toBe(1);
});
