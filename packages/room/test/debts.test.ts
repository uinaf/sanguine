import type { Proposal } from "@sanguine.build/core";
import type { Author } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  endRun,
  readEntries,
  remove,
  seenUpTo,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld, settle, type Tab, type World } from "./harness.ts";
import { arrives, passes } from "./people.ts";

const bytesInASecond = 32 * 1024;
const savedUp = 256 * 1024;
const text = "t".repeat(65_536);

const largeOf = (client: string, number: number, author = "ann", texts = 15): Proposal =>
  edit(
    `${client}${number}/x`,
    author,
    Array.from({ length: texts }, (_, index) => create(`${client}${number}-${index}`, { text })),
  );

const answersIn = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^[A-Z]\d+ (?:saved|refused|forgotten)/u.test(line));

function bytesOf({ batches }: World, isMeant: (author: Author) => boolean): number {
  const sizes = batches
    .flatMap(({ entries }) => entries)
    .filter((entry) => {
      const [maker] = readEntries([entry])[0]?.writers ?? [];

      return maker !== undefined && isMeant(maker);
    })
    .map(({ length }) => length);

  return sizes.reduce((sum, size) => sum + size, 0);
}

const isAnn = ({ id }: Author): boolean => id === "ann";

test(
  "two tabs of one person get the rate of one, and nobody else waits",
  { timeout: 30_000 },
  async () => {
    const here = openWorld();
    const tabs = [await joined(here, "A"), await joined(here, "B")];
    const bob = await joined(here, "C", { author: "bob" });
    const largest = 3 * text.length + 1024;

    for (const number of [1, 2, 3, 4, 5]) {
      tabs[0]?.edit(largeOf("A", number, "ann", 3));
      tabs[1]?.edit(largeOf("B", number, "ann", 3));
    }

    await settle();
    bob.edit(edit("C1/x", "bob", [create("small")]));
    await hears(bob, "C1 saved");

    for (let second = 0; second <= 50; second += 1) {
      const most = savedUp + second * bytesInASecond + largest;

      expect(bytesOf(here, isAnn), `after ${second} s`).toBeLessThanOrEqual(most);
      await passes(here, 1000);
    }

    expect(tabs.map(answersIn)).toEqual([
      ["A1 saved", "A2 saved", "A3 saved", "A4 saved", "A5 saved"],
      ["B1 saved", "B2 saved", "B3 saved", "B4 saved", "B5 saved"],
    ]);
  },
);

test("the largest edit is saved at once, and the next one when its bytes are paid", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(largeOf("A", 1));
  ann.edit(edit("A2/x", "ann", [create("small")]));
  await hears(ann, "A1 saved");

  const seconds = (bytesOf(here, isAnn) - savedUp) / bytesInASecond;

  await passes(here, Math.floor(seconds * 10) * 100);
  expect(answersIn(ann), "just before").toEqual(["A1 saved"]);
  await passes(here, 200);
  expect(answersIn(ann)).toEqual(["A1 saved", "A2 saved"]);
});

test("a new edit never passes one that waits, also when the debt is just paid", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(largeOf("A", 1));
  await hears(ann, "A1 saved");
  ann.edit(edit("A2/x", "ann", [create("card", { x: 1 })]));
  await settle();
  here.clock.pass(60_000);
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  await hears(ann, "A3 saved");
  expect(answersIn(ann)).toEqual(["A1 saved", "A2 saved", "A3 saved"]);
});

test("all agents of a person have one count, and their person another one", async () => {
  const here = openWorld();
  const first = await joined(here, "A", { author: "planner for ann" });
  const second = await joined(here, "B", { author: "writer for ann" });
  const ann = await joined(here, "C");

  first.edit(asks("A1/x", "planner 0/ann", startRun()));
  await hears(first, "A1 saved");
  second.edit(asks("B1/x", "writer 0/ann", startRun()));
  await hears(second, "B1 saved");
  first.edit(largeOf("A", 2, "planner 1/ann"));
  await hears(first, "A2 saved");
  second.edit(edit("B2/x", "writer 2/ann", [create("small")]));
  ann.edit(edit("C1/x", "ann", [create("hers")]));
  await hears(ann, "C1 saved");
  await settle();
  expect(answersIn(second)).toEqual(["B1 saved"]);
  await passes(here, 30_000);
  expect(answersIn(second)).toEqual(["B1 saved", "B2 saved"]);
});

test("a person stops an agent at once, also while more of their own edits wait than fit", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(agent, "B1 saved");
  agent.edit(seenUpTo(2, edit("B2/x", "planner 2/ann", [set("card", "x", 5)])));
  await hears(agent, "B2 saved");
  ann.edit(largeOf("A", 2));
  await hears(ann, "A2 saved");

  for (const number of [3, 4, 5, 6]) {
    ann.edit(largeOf("A", number));
  }

  ann.edit(asks("A7/x", "ann", endRun(2, "stopped")));
  await hears(ann, "A7 saved");
  ann.edit(asks("A8/x", "ann", undoRun(2)));
  await passes(here, 200);
  expect(answersIn(ann), "no undo without the edits that did not fit").toEqual([
    "A1 saved",
    "A2 saved",
    "A7 saved",
  ]);
});

const keptIn = ({ batches }: World): ReadonlyArray<string> =>
  readEntries(batches.flatMap(({ entries }) => entries)).flatMap(({ kind }) =>
    kind.case === "undo"
      ? kind.value.objects.flatMap(({ keptParts }) => keptParts.map(({ field }) => field))
      : [],
  );

test("an undo does not wait for the debt, but sees the person's own edits that wait", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const second = await joined(here, "C");
  const agent = await joined(here, "B", { author: "planner for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0, y: 0 })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  agent.edit(
    seenUpTo(2, edit("B2/x", "planner 2/ann", [set("card", "x", 5), set("card", "y", 5)])),
  );
  agent.edit(asks("B3/x", "planner 0/ann", startRun()));
  await hears(agent, "B3 saved");
  ann.edit(largeOf("A", 2));
  await hears(ann, "A2 saved");
  ann.edit(edit("A3/x", "ann", [set("card", "x", 7), create("large", { text })]));
  ann.edit(asks("A4/x", "ann", undoRun(2)));
  second.edit(asks("C1/x", "ann", undoRun(4)));
  await hears(second, "C1 saved");
  expect(answersIn(ann), "in debt").toEqual(["A1 saved", "A2 saved"]);
  await passes(here, 30_000);
  await settle();
  expect(answersIn(ann)).toEqual(["A1 saved", "A2 saved", "A3 saved", "A4 saved"]);
  expect(keptIn(here), "what stays").toEqual(["x"]);
});

test("a refused edit costs the bytes of its message", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const { edit: large, ...rest } = largeOf("A", 1);
  const wrong = { ...large, changes: [...large.changes, set("nothing", "x", 1)] };
  const seconds = (15 * text.length - savedUp) / bytesInASecond;

  ann.edit({ ...rest, edit: wrong });
  ann.edit(edit("A2/x", "ann", [create("small")]));
  await hears(ann, "A1 refused objectMissing");
  await passes(here, Math.floor(seconds) * 1000);
  expect(answersIn(ann), "before its bytes are paid").toEqual(["A1 refused objectMissing"]);
  await passes(here, 1000);
  expect(answersIn(ann)).toEqual(["A1 refused objectMissing", "A2 saved"]);
});

test("an edit that is sent again costs nothing", async () => {
  const here = openWorld();
  const first = await joined(here, "A");

  first.edit(largeOf("A", 1, "ann", 3));
  await hears(first, "A1 saved");

  const again = await joined(here, "A");

  for (let time = 0; time < 5; time += 1) {
    again.edit(largeOf("A", 1, "ann", 3));
  }

  again.edit(edit("A2/x", "ann", [create("small")]));
  await hears(again, "A2 saved");
});

test(
  "a page that waits hears so, keeps its connection, and each edit is saved once",
  { timeout: 30_000 },
  async () => {
    const here = openWorld();
    const { client, dials } = await arrives(here, "ann");

    const large = Array.from({ length: 7 }, (_, index) => create(`large-${index}`, { text }));
    const second = Array.from({ length: 7 }, (_, index) => create(`second-${index}`, { text }));

    await client.add({ kind: "changes", changes: [...large, ...second] });
    await becomes(() => bytesOf(here, isAnn) > 0, true);
    await client.add({ kind: "changes", changes: [create("small")] });
    expect(client.picture().isSlowed).toBe(false);
    await passes(here, 5100);
    expect(client.picture()).toMatchObject({ isSlowed: true, connection: "live" });
    await passes(here, 13_000);
    expect(client.picture().list.map(({ state }) => state)).toContain("waiting");
    await passes(here, 12_000);
    expect(client.picture()).toMatchObject({ isSlowed: false, connection: "live" });
    expect(client.picture().list.map(({ state }) => state)).toEqual(["saved", "saved"]);
    expect(dials(), "connections").toBe(1);
    expect(readEntries(here.batches.flatMap(({ entries }) => entries))).toHaveLength(2);
  },
);

test("a new connection does not pay the debt, and what waited is saved once and in order", async () => {
  const here = openWorld();
  const first = await joined(here, "A");
  const small = [2, 3, 4].map((number) => edit(`A${number}/x`, "ann", [create(`small-${number}`)]));

  first.edit(largeOf("A", 1));
  await hears(first, "A1 saved");

  for (const each of small) {
    first.edit(each);
  }

  await passes(here, 10_000);
  first.leaves();

  const again = await joined(here, "A");

  for (const each of small) {
    again.edit(each);
  }

  await passes(here, 10_000);
  expect(answersIn(again), "after 20 s").toEqual([]);
  await passes(here, 10_000);
  expect(answersIn(again)).toEqual(["A2 saved", "A3 saved", "A4 saved"]);
  expect(readEntries(here.batches.flatMap(({ entries }) => entries))).toHaveLength(4);
});

test("only 2 MiB of one person wait, and the large edit of another one still fits", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 5; number += 1) {
    ann.edit(largeOf("A", number));
  }

  await settle();
  bob.edit(largeOf("B", 1, "bob"));
  await hears(bob, "B1 saved");
  await passes(here, 5100);
  expect(ann.heard.filter((line) => line.startsWith("later"))).toEqual(["later 3"]);
});

test("what an edit costs still counts when the journal has not answered yet", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  for (let index = 0; index < 4; index += 1) {
    ann.edit(
      edit(`A${index + 1}/x`, "ann", [create(`card-${index}`, { a: text, b: text, c: text })]),
    );
    await hears(ann, `A${index + 1} saved`);
    await passes(here, index < 3 ? 10_000 : 7900);
  }

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(
    edit(
      "A5/x",
      "ann",
      [0, 1, 2, 3].map((index) => remove(`card-${index}`)),
    ),
  );
  await settle();
  await passes(here, 500);
  ann.edit(edit("A6/x", "ann", [create("small")]));
  await settle();
  stored.resolve(undefined);
  await hears(ann, "A6 saved");
  ann.edit(edit("A7/x", "ann", [create("next")]));
  await passes(here, 5000);
  expect(answersIn(ann).at(-1)).toBe("A6 saved");
  await passes(here, 15_000);
  expect(answersIn(ann).at(-1)).toBe("A7 saved");
});

test("another tab never passes what waits, also when the clock jumps", async () => {
  const here = openWorld();
  const first = await joined(here, "A");
  const second = await joined(here, "B");
  const ends: Array<string> = [];

  first.edit(largeOf("A", 1));
  await hears(first, "A1 saved");
  first.edit(edit("A2/x", "ann", [create("card", { x: 1 })]));
  await settle();
  here.clock.pass(60_000);
  second.edit(edit("B1/x", "ann", [create("other")]));
  await hears(second, "B1 saved");
  ends.push(...second.heard.filter((line) => /^entry \d+ is/u.test(line)));
  expect(ends.map((line) => line.split(" ").at(-1))).toEqual(["A1", "A2", "B1"]);
});
