import type { Core } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import { decodeCoreInput, encodeCoreInput, encodeCoreOutput } from "../../core/gen/core.ts";
import { asks, create, edit, newCore, remove, set, startRun } from "../../core/test/words.ts";
import { takes } from "../../testing/src/takes.ts";
import { claims, clockMarginMs } from "../src/budget.ts";
import { becomes, hears, joined, openWorld, settle, type Tab, type World } from "./harness.ts";

type Options = NonNullable<Parameters<typeof openWorld>[0]>;

function shortCore(edits: number) {
  const groups: Array<string> = [];
  const most = { edits };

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

        groups.push(
          value.proposals.map(({ edit: { clientId, number } }) => `${clientId}${number}`).join(" "),
        );

        if (most.edits === 0) {
          const none = encodeCoreOutput({
            kind: { case: "released", value: { answers: [], held: [] } },
          });

          return none.ok ? none.bytes : bytes;
        }

        const less = encodeCoreInput({
          kind: {
            case: "decide",
            value: { ...value, proposals: value.proposals.slice(0, most.edits) },
          },
        });

        return core.step(less.ok ? less.bytes : bytes);
      },
    };
  };

  return { groups, most, openCore };
}

function holdsBack(here: World) {
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });

  return () => {
    stored.resolve(undefined);
  };
}

async function together(
  most: number,
  work: (ann: Tab, here: World) => void,
  options: Options = {},
) {
  const { groups, openCore } = shortCore(most);
  const here = openWorld({ ...options, openCore });
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card"), create("other")]));
  await hears(ann, "A1 saved");
  groups.length = 0;

  const goOn = holdsBack(here);

  ann.edit(edit("A2/x", "ann", [set("card", "x", 2)]));
  await becomes(() => here.batches.length, 2);
  work(ann, here);
  await settle();

  return { here, ann, groups, goOn };
}

const answers = ({ heard }: Tab): Array<string> => heard.filter((line) => /^A\d+ /u.test(line));
const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);
const numbers = [3, 4, 5, 6, 7];

const moves = (ann: Tab): void => {
  for (const number of numbers) {
    ann.edit(move(number));
  }
};

test("what the core did not take goes first in the next group, and everything is saved in order", async () => {
  const { here, ann, groups, goOn } = await together(2, moves);

  goOn();
  await hears(ann, "A7 saved");
  expect(groups).toEqual(["A2", "A3 A4 A5 A6 A7", "A5 A6 A7", "A7"]);
  expect(answers(ann)).toEqual([1, 2, ...numbers].map((number) => `A${number} saved`));
  expect(ann.savedAt.at(-1)).toBe("A7 at 7");
  expect(here.looks, "nobody looks again").toEqual([]);
  expect(here.problems).toEqual([]);
});

test("an early end without an entry answers only what the core took", async () => {
  const { here, ann, groups, goOn } = await together(2, (tab) => {
    for (const number of numbers) {
      tab.edit(edit(`A${number}/x`, "ann", [remove(`gone ${number}`)]));
    }
  });

  goOn();
  await hears(ann, "A7 refused objectMissing");
  expect(groups).toEqual(["A2", "A3 A4 A5 A6 A7", "A5 A6 A7", "A7"]);
  expect(answers(ann).slice(2)).toEqual(
    numbers.map((number) => `A${number} refused objectMissing`),
  );
  expect(here.problems).toEqual([]);
});

test("a group that is too large for the journal goes again before what the core did not take", async () => {
  const { here, ann, groups, goOn } = await together(2, moves);

  here.answer(async (batch, really) =>
    batch.entries.length > 1 ? { tag: "failed", reason: "too_large" } : really(batch),
  );
  goOn();
  await hears(ann, "A7 saved");
  expect(groups).toEqual(["A2", "A3 A4 A5 A6 A7", "A3", "A4", "A5 A6 A7", "A5", "A6", "A7"]);
  expect(answers(ann)).toEqual([1, 2, ...numbers].map((number) => `A${number} saved`));
});

test("an edit that comes a second time while it waits again is saved once", async () => {
  const { here, ann, goOn } = await together(1, moves);
  const again = Promise.withResolvers<undefined>();
  const before = here.batches.length;

  here.answer(async (batch, really) => {
    await again.promise;

    return really(batch);
  });
  goOn();
  await becomes(() => here.batches.length, before + 1);
  ann.edit(move(5));
  again.resolve(undefined);
  await hears(ann, "A7 saved");
  await settle();
  expect(answers(ann)).toEqual([1, 2, ...numbers].map((number) => `A${number} saved`));
});

test("an agent's edit that waits again keeps nobody from a hold once the others are stored", async () => {
  const { groups, openCore } = shortCore(1);
  const here = openWorld({ openCore });
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/x", "ann", [create("card"), create("other"), create("third")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");

  const first = holdsBack(here);

  ann.edit(edit("A2/x", "ann", [set("third", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  bot.edit(edit("B2/x", "bot 2/ann", [set("other", "x", 2)]));
  bot.edit(edit("B3/x", "bot 2/ann", [set("card", "x", 3)]));
  await settle();

  const second = holdsBack(here);

  groups.length = 0;

  first();
  await becomes(() => here.batches.length, 4);
  expect(groups).toEqual(["B2 B3"]);
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  ann.say({ case: "hold", value: { grab: 2, objectIds: ["other"], over: false } });
  await settle();

  const grants = () =>
    ann.heard.filter((line) => line.startsWith("hold")).map((line) => line.slice(0, 6));

  expect(grants()).toEqual([]);
  second();
  await hears(bot, "B2 saved");
  expect(grants()).toEqual(["hold 1", "hold 2"]);
  await becomes(() => bot.heard.some((line) => line.startsWith("B3 refused held")), true);
});

test("a room that ends says nothing about what waits again", async () => {
  const { here, ann, goOn } = await together(2, moves);
  const again = Promise.withResolvers<undefined>();
  const before = here.batches.length;

  here.answer(async (batch, really) => {
    await again.promise;

    return really(batch);
  });
  goOn();
  await becomes(() => here.batches.length, before + 1);

  const isOver = here.rooms.stop();

  again.resolve(undefined);
  await isOver;
  expect(answers(ann)).toEqual(["A1 saved", "A2 saved", "A3 saved", "A4 saved"]);
});

test("what the core did not take goes before what did not fit into the group", async () => {
  const { groups, openCore } = shortCore(1);
  const here = openWorld({ openCore });
  const text = "t".repeat(65_536);
  const names = ["ann", "ben", "cem", "dee"];
  const tabs = await Promise.all(names.map((author) => joined(here, author, { author })));
  const [ann, ...others] = tabs;
  const goOn = holdsBack(here);

  ann?.edit(edit("ann1/x", "ann", [create("card")]));
  await becomes(() => here.batches.length, 1);

  for (const [index, tab] of others.entries()) {
    const name = names[index + 1] ?? "";
    const large = Array.from({ length: 15 }, (_, at) => create(`${name}-${at}`, { text }));

    tab.edit(edit(`${name}1/x`, name, large));
    await settle();
  }

  goOn();
  await becomes(() => here.batches.length, 4);
  await settle();
  expect(groups).toEqual(["ann1", "ben1 cem1", "cem1 dee1", "dee1"]);
});

test("a core that answers nothing of a group is wrong, and the room does not ask for ever", async () => {
  const { groups, most, openCore } = shortCore(9);
  const here = openWorld({ openCore });
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  most.edits = 0;
  ann.edit(move(2));
  await becomes(
    () => here.problems.map(({ error }) => error.message),
    ['"canvas" does not store edit 2 of client "A": the core answered another edit'],
  );
  expect(groups).toEqual(["A1", "A2"]);
});

test("a core that answers nothing of several edits is wrong too", async () => {
  const { groups, most, openCore } = shortCore(9);
  const here = openWorld({ openCore });
  const ann = await joined(here, "A");
  const goOn = holdsBack(here);

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await becomes(() => here.batches.length, 1);
  ann.edit(move(2));
  ann.edit(move(3));
  await settle();
  most.edits = 0;
  goOn();
  await becomes(
    () => here.problems.map(({ error }) => error.message),
    ['"canvas" does not store edit 2 of client "A": the core answered another edit'],
  );
  expect(groups).toEqual(["A1", "A2 A3", "A2"]);
});

test("saved and refused edits of one short group each get their own answer", async () => {
  const { ann, groups, goOn } = await together(3, (tab) => {
    for (const number of numbers) {
      tab.edit(number % 2 === 0 ? move(number) : edit(`A${number}/x`, "ann", [remove("gone")]));
    }
  });

  goOn();
  await hears(ann, "A7 refused objectMissing");
  await hears(ann, "A6 saved");
  expect(groups).toEqual(["A2", "A3 A4 A5 A6 A7", "A6 A7"]);
  expect(answers(ann).toSorted()).toEqual([
    "A1 saved",
    "A2 saved",
    "A3 refused objectMissing",
    "A4 saved",
    "A5 refused objectMissing",
    "A6 saved",
    "A7 refused objectMissing",
  ]);
  expect(ann.savedAt).toEqual(["A1 at 1", "A2 at 2", "A4 at 3", "A6 at 4"]);
});

test("after the journal says that it knows an edit, the group goes again before the others", async () => {
  const { here, ann, groups, goOn } = await together(2, moves);

  here.answer(async (batch, really) =>
    batch.entries.length > 1 ? { tag: "known", edits: [undefined, undefined] } : really(batch),
  );
  goOn();
  await hears(ann, "A7 saved");
  expect(groups).toEqual(["A2", "A3 A4 A5 A6 A7", "A3", "A4", "A5 A6 A7", "A5", "A6", "A7"]);
  expect(answers(ann)).toEqual([1, 2, ...numbers].map((number) => `A${number} saved`));
});

test("edits that wait after a takeover and edits that wait again each keep their order", async () => {
  const { groups, openCore } = shortCore(1);
  const here = openWorld({ openCore });

  await takes(here.journal, "canvas");
  here.database.exec("UPDATE canvas SET extended = extended - 5000");

  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  groups.length = 0;

  const goOn = holdsBack(here);

  ann.edit(move(2));
  await becomes(() => here.batches.length, 3);
  bot.edit(edit("B2/x", "bot 2/ann", [create("theirs")]));
  bot.edit(edit("B3/x", "bot 2/ann", [set("theirs", "x", 3)]));
  ann.edit(move(3));
  ann.edit(move(4));
  await settle();
  goOn();
  await hears(ann, "A4 saved");
  expect(groups).toEqual(["A2", "A3 A4", "A4"]);

  for (let passed = 0; passed < claims.lastsMs + clockMarginMs; passed += 250) {
    here.clock.pass(250);
    await settle();
  }

  await hears(bot, "B3 saved");
  expect(groups.slice(3)).toEqual(["B2 B3", "B3"]);
  expect(bot.savedAt).toEqual(["B1 at 2", "B2 at 6", "B3 at 7"]);
});
