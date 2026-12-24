import type { Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { countAll } from "../counts.ts";
import { define, pack } from "../workloads.ts";
import type { World } from "../world.ts";

const create = (objectId: string): Change => ({
  kind: { case: "create", value: { objectId, type: "card", fields: [] } },
});

const openTwo = async (world: World) => {
  await world.startServer();

  return { ann: await world.openTab(), bob: await world.openTab() };
};

test("counts what one edit must cost with two tabs", { timeout: 60_000 }, async () => {
  const counted = await countAll([
    pack(
      define({
        name: "one",
        start: { objects: 0, tabs: 2 },
        prepare: openTwo,
        steps: [{ name: "add a card", run: (world, { ann }) => world.change(ann, [create("a")]) }],
      }),
    ),
  ]);

  expect(counted).toMatchObject({
    tag: "right",
    measured: {
      one: {
        "add a card": {
          "messages to the server": 1,
          "messages to the tabs": 3,
          "disk syncs": 1,
          "database rows written": 2,
        },
      },
    },
  });
});

test("a canvas that is not as expected has no numbers", { timeout: 60_000 }, async () => {
  const counted = await countAll([
    pack(
      define({
        name: "wrong",
        start: { objects: 0, tabs: 2 },
        prepare: openTwo,
        steps: [
          { name: "add a card", run: (world, { ann }) => world.change(ann, [create("a")]) },
          {
            name: "add another one behind its back",
            run: async (world, { bob }) => {
              await bob.client.change([create("b")]);
              await world.change(bob, [create("c")]);
            },
          },
        ],
      }),
    ),
  ]);

  expect(counted).toEqual({
    tag: "wrong",
    where: "wrong, add another one behind its back",
    difference: {
      expected: "object 2 of 2: card c: ",
      got: "object 2 of 3: card b: ",
    },
  });
});

const oneCard = async (world: World) => {
  const { ann } = await openTwo(world);

  await world.change(ann, [create("a")]);
};

test("a workload that starts with other objects has no numbers", { timeout: 60_000 }, async () => {
  const start = { objects: 2, tabs: 2 };

  expect(
    await countAll([pack(define({ name: "small", start, prepare: oneCard, steps: [] }))]),
  ).toEqual({
    tag: "wrong",
    where: "small, before the first step",
    difference: { expected: "2 tabs with 2 objects each", got: "2 tabs with 1 objects each" },
  });
});

test("a step in which too little time passes has no numbers", { timeout: 60_000 }, async () => {
  const short = {
    name: "wait a minute",
    passesMs: 60_000,
    run: (world: World) => world.pass(59_000),
  };

  expect(
    await countAll([
      pack(
        define({
          name: "short",
          start: { objects: 1, tabs: 2 },
          prepare: oneCard,
          steps: [short],
        }),
      ),
    ]),
  ).toEqual({
    tag: "wrong",
    where: "short, wait a minute",
    difference: {
      expected: "60000 ms pass in the tabs and in the server",
      got: "59000 and 59000 ms",
    },
  });
});
