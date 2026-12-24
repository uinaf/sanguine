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
    difference: { expected: "no b", got: "card b: " },
  });
});
