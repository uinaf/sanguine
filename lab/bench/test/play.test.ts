import { type Change, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { lookMs, patience as clientPatience } from "../../../packages/client/src/budget.ts";
import { claims, patience as roomPatience } from "../../../packages/room/src/budget.ts";
import { countAll } from "../counts.ts";
import { extendsEveryMs, restMs } from "../play.ts";
import type { Tab } from "../tabs.ts";
import { define, pack } from "../workloads.ts";
import type { World } from "../world.ts";

const create = (objectId: string): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      objectId,
      type: "card",
      fields: [],
      place: { parentId: "", order: Uint8Array.of(128) },
      point: { x: 0, y: 0 },
    },
  },
});

const extensions = 7;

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
          "disk syncs": 1 + extensions,
          "database transactions": 1 + extensions,
          "database rows written": 4 + extensions,
        },
      },
    },
  });
});

test("counts what edits that share a batch must cost", { timeout: 60_000 }, async () => {
  const counted = await countAll([
    pack(
      define({
        name: "shared",
        start: { objects: 0, tabs: 2 },
        prepare: openTwo,
        steps: [
          {
            name: "add 1 card, and 5 in the batch after it",
            run: (world, { ann, bob }) =>
              world.together(
                ["a", "b", "c", "d", "e", "f"].map((id, index) => ({
                  tab: index % 2 === 0 ? ann : bob,
                  changes: [create(id)],
                })),
              ),
          },
        ],
      }),
    ),
  ]);

  const [batches, tabs, edits] = [2, 2, 6];

  expect(counted).toMatchObject({
    tag: "right",
    measured: {
      shared: {
        "add 1 card, and 5 in the batch after it": {
          "messages to the server": edits,
          "messages to the tabs": batches * tabs + edits,
          "disk syncs": batches + extensions,
          "database transactions": batches + extensions,
          "database rows written": 2 * batches + 2 * edits + extensions,
        },
      },
    },
  });
});

test.each([
  ["saved", [create("a")]],
  ["refused for another reason", [create("a"), create("a")]],
])("an edit that is %s has no numbers", { timeout: 60_000 }, async (_, changes) => {
  const steps = [
    {
      name: "refuse an edit",
      run: (world: World, { ann }: { ann: Tab }) =>
        world.refuse(ann, changes, RefusalReason.objectMissing),
    },
  ];

  await expect(
    countAll([
      pack(define({ name: "no", start: { objects: 0, tabs: 2 }, prepare: openTwo, steps })),
    ]),
  ).rejects.toThrow(/ended as .+, not as /u);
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
              await bob.client.add({ kind: "changes", changes: [create("b")] });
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
      expected: "object 2 of 2: card c at 0 0 by visitor: ",
      got: "object 2 of 3: card b at 0 0 by visitor: ",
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

test("a step that costs nothing has no numbers", { timeout: 60_000 }, async () => {
  const steps = [{ name: "add a card", run: async () => {} }];

  expect(
    await countAll([
      pack(define({ name: "empty", start: { objects: 1, tabs: 2 }, prepare: oneCard, steps })),
    ]),
  ).toEqual({
    tag: "wrong",
    where: "empty, add a card",
    difference: {
      expected: "a step that costs work, or is quiet on purpose",
      got: "nothing but the extensions of the claim",
    },
  });
});

test("nobody comes back before the step that brings them back", { timeout: 60_000 }, async () => {
  const steps = [
    { name: "stop", run: (world: World) => world.stopServer() },
    { name: "start", run: (world: World) => world.startServer() },
    { name: "come back", run: (world: World) => world.comeBack() },
  ];

  expect(
    await countAll([
      pack(define({ name: "away", start: { objects: 1, tabs: 2 }, prepare: oneCard, steps })),
    ]),
  ).toMatchObject({
    tag: "wrong",
    where: "away, start",
    difference: { got: "nothing but the extensions of the claim" },
  });
});

test("a step in which nobody was away has no numbers", { timeout: 60_000 }, async () => {
  const steps = [{ name: "come back", run: (world: World) => world.comeBack() }];

  expect(
    await countAll([
      pack(define({ name: "here", start: { objects: 1, tabs: 2 }, prepare: oneCard, steps })),
    ]),
  ).toEqual({
    tag: "wrong",
    where: "here, come back",
    difference: {
      expected: "every tab is offline until the step in which it comes back",
      got: "2 of 2 tabs came back before it",
    },
  });
});

test("a quiet step without any time has no numbers", { timeout: 60_000 }, async () => {
  const steps = [{ name: "wait", passesMs: 0, isQuiet: true, run: async () => {} }];

  expect(
    await countAll([
      pack(define({ name: "quiet", start: { objects: 1, tabs: 2 }, prepare: oneCard, steps })),
    ]),
  ).toEqual({
    tag: "wrong",
    where: "quiet, wait",
    difference: { expected: "a quiet step names the time that passes in it", got: "0 ms" },
  });
});

test("a timed step waits 2 seconds longer than the longest wait of the client and the room", () => {
  const waits = [
    lookMs,
    clientPatience.answerMs,
    clientPatience.longestPauseMs,
    roomPatience.answerMs,
    roomPatience.longestBetweenMs,
  ];

  expect(restMs.timed).toBe(Math.max(...waits) + 2000);
});

test("the bench knows how often a server extends its claims", () => {
  expect(extendsEveryMs).toBe(claims.everyMs);
});
