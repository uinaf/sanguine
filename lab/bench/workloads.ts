import { type Change, RefusalReason, type Value } from "@sanguine.build/proto/v1";

import type { Tab } from "./tabs.ts";
import type { World } from "./world.ts";

export type Start = { objects: number; tabs: number };

type Step<State> = {
  name: string;
  run: (world: World, state: State) => Promise<void>;
} & ({ passesMs?: undefined; isQuiet?: undefined } | { passesMs: number; isQuiet?: boolean });

/** Each step is measured alone. What `prepare` does is not measured. */
export type Workload<State = unknown> = {
  name: string;
  /** What must be there before the first step. The bench checks it. */
  start: Start;
  /** Only then does the server take any, so that they change no other count. */
  takesSnapshots?: boolean;
  prepare: (world: World) => Promise<State>;
  steps: Array<Step<State>>;
};

const seed = 27;
const unit = 64;
const words = ["canvas", "agent", "person", "card", "saved", "hold", "undo", "é", "日本", "🎨"];

const whole = (value: number): Value => ({ kind: { case: "whole", value } });
const text = (value: string): Value => ({ kind: { case: "text", value } });

type Random = (below: number) => number;

function newRandom(): Random {
  let state = seed;

  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

const idOf = (index: number): string => `card-${String(index).padStart(5, "0")}`;

const write = (random: Random, length: number): string =>
  Array.from({ length }, () => words[random(words.length)]).join(" ");

const onCanvas = { parentId: "", order: Uint8Array.of(128) };

const somewhere = (random: Random) => ({ x: random(20_000 * unit), y: random(20_000 * unit) });

const create = (random: Random, index: number): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      objectId: idOf(index),
      type: "card",
      place: onCanvas,
      point: somewhere(random),
      fields: [
        { name: "width", value: whole(240 * unit) },
        { name: "height", value: whole(160 * unit) },
        { name: "color", value: text("#f4a261") },
        { name: "title", value: text(write(random, 6)) },
      ],
    },
  },
});

const set = (index: number, name: string, value: Value): Change => ({
  seenUpTo: 0,
  kind: { case: "setField", value: { objectId: idOf(index), field: { name, value } } },
});

const move = (random: Random, index: number): Array<Change> => [
  {
    seenUpTo: 0,
    kind: {
      case: "setPoint",
      value: { objectId: idOf(index), from: { parentId: "" }, point: somewhere(random) },
    },
  },
];

const remove = (index: number): Change => ({
  seenUpTo: 0,
  kind: { case: "delete", value: { objectId: idOf(index), from: { parentId: "" } } },
});

const count = (length: number): Array<number> => Array.from({ length }, (_, index) => index);

async function fill(
  world: World,
  tab: Tab,
  random: Random,
  { objects, perEdit }: { objects: number; perEdit: number },
): Promise<void> {
  for (let start = 0; start < objects; start += perEdit) {
    await world.change(
      tab,
      count(Math.min(perEdit, objects - start)).map((index) => create(random, start + index)),
    );

    if (start + perEdit < objects) {
      await world.pass(perEdit * 10);
    }
  }
}

type Room = { random: Random; ann: Tab; bob: Tab };

async function openRoom(world: World, objects: number): Promise<Room> {
  const random = newRandom();

  await world.startServer();

  const ann = await world.openTab();

  await fill(world, ann, random, { objects, perEdit: 100 });

  return { random, ann, bob: await world.openTab() };
}

const missing = 99_999;

async function refuse(world: World, tab: Tab, random: Random, edits: number): Promise<void> {
  for (const index of count(edits)) {
    await (index % 2 === 0
      ? world.refuse(tab, [create(random, index)], RefusalReason.objectExists)
      : world.refuse(tab, move(random, missing), RefusalReason.objectMissing));
  }
}

export const define = <State>(workload: Workload<State>): Workload<State> => workload;

const open = define({
  name: "open",
  start: { objects: 200, tabs: 1 },
  prepare: async (world) => {
    await world.startServer();
    await fill(world, await world.openTab(), newRandom(), { objects: 200, perEdit: 100 });
    await world.stopServer();
  },
  steps: [
    {
      name: "the server starts, and the first person comes back to 200 objects",
      run: async (world) => {
        await world.startServer();
        await world.comeBack();
      },
    },
    {
      name: "a new person opens 200 objects",
      run: async (world) => {
        await world.openTab();
      },
    },
  ],
});

const edit = define({
  name: "edit",
  start: { objects: 100, tabs: 2 },
  prepare: (world) => openRoom(world, 100),
  steps: [
    {
      name: "create 50 objects, one by one",
      run: async (world, { ann, random }) => {
        for (const index of count(50)) {
          await world.change(ann, [create(random, 100 + index)]);
        }
      },
    },
    {
      name: "move 100 objects, one by one",
      run: async (world, { ann, random }) => {
        for (const index of count(100)) {
          await world.change(ann, move(random, index));
        }
      },
    },
    {
      name: "write 50 texts, one by one",
      run: async (world, { bob, random }) => {
        for (const index of count(50)) {
          await world.change(bob, [set(index, "title", text(write(random, 40)))]);
        }
      },
    },
    {
      name: "delete 20 objects, one by one",
      run: async (world, { bob }) => {
        for (const index of count(20)) {
          await world.change(bob, [remove(index)]);
        }
      },
    },
    {
      name: "change 40 objects in one edit",
      run: async (world, { ann, random }) => {
        await world.change(
          ann,
          count(40).flatMap((index) => move(random, 50 + index)),
        );
      },
    },
  ],
});

type Crowd = { random: Random; ann: Tab; tabs: ReadonlyArray<Tab> };

function moveTogether(
  world: World,
  { random, ann, tabs }: Crowd,
  next: number,
  isRefused: (index: number) => boolean = () => false,
): Promise<void> {
  const others = count(Math.ceil(next / tabs.length))
    .flatMap(() => tabs)
    .slice(0, next)
    .map((tab, index) =>
      isRefused(index)
        ? { tab, changes: move(random, missing), refused: RefusalReason.objectMissing }
        : { tab, changes: move(random, 1 + index) },
    );

  return world.together([{ tab: ann, changes: move(random, 0) }, ...others]);
}

function setTogether(
  world: World,
  { random, ann, tabs }: Crowd,
  edits: number,
  changes: (random: Random) => Array<Change>,
  refused?: RefusalReason,
): Promise<void> {
  const others = count(Math.ceil(edits / tabs.length)).flatMap(() => tabs);

  return world.together([
    { tab: ann, changes: [set(0, "f000", whole(1))] },
    ...others
      .slice(0, edits)
      .map((tab) => ({ tab, changes: changes(random), ...(refused && { refused }) })),
  ]);
}

const batch = define({
  name: "batch",
  start: { objects: 400, tabs: 4 },
  prepare: async (world): Promise<Crowd> => {
    const { random, ann, bob } = await openRoom(world, 400);

    return { random, ann, tabs: [ann, bob, await world.openTab(), await world.openTab()] };
  },
  steps: [
    {
      name: "move 1 object, and 8 in the batch after it",
      run: (world, crowd) => moveTogether(world, crowd, 8),
    },
    {
      name: "move 1 object, and 64 in the batch after it",
      run: (world, crowd) => moveTogether(world, crowd, 64),
    },
    {
      name: "refuse 10 edits on 400 objects",
      run: (world, { ann, random }) => refuse(world, ann, random, 10),
    },
    {
      name: "move 1 object, and 2 in the batch after it",
      run: (world, crowd) => moveTogether(world, crowd, 2),
    },
    {
      name: "move 1 object, and 6 around 3 refusals in the batch after it",
      run: (world, crowd) => moveTogether(world, crowd, 9, (index) => index % 3 === 1),
    },
  ],
});

const crowded = define({
  name: "crowded",
  start: { objects: 40, tabs: 2 },
  prepare: async (world): Promise<Crowd> => {
    const names = count(1000).map((index) => `f${String(index).padStart(3, "0")}`);
    const fields = names.map((name) => ({ name, value: whole(0) }));

    await world.write([
      ...count(40).map((index) => ({
        author: "visitor",
        changes: [
          {
            seenUpTo: 0,
            kind: {
              case: "create" as const,
              value: {
                objectId: idOf(index),
                type: "card",
                fields,
                place: onCanvas,
                point: { x: 0, y: 0 },
              },
            },
          },
        ],
      })),
      ...names.slice(1).map((name) => ({
        author: `the person of ${name}`,
        changes: count(40).map((index) => set(index, name, whole(1))),
      })),
    ]);
    await world.startServer();

    const ann = await world.openTab();

    return { random: newRandom(), ann, tabs: [await world.openTab()] };
  },
  steps: [
    {
      name: "change one card in 2 edits of 3,800 changes, as the first of its 1,000 writers",
      run: (world, crowd) =>
        setTogether(world, crowd, 2, (random) =>
          count(3800).map(() => set(0, "f000", whole(random(20_000 * unit)))),
        ),
    },
    {
      name: "refuse 8 edits that each add 900 fields to a new card",
      run: (world, crowd) =>
        setTogether(
          world,
          crowd,
          8,
          () => [
            {
              seenUpTo: 0,
              kind: {
                case: "create",
                value: {
                  objectId: idOf(40),
                  type: "card",
                  fields: [],
                  place: onCanvas,
                  point: { x: 0, y: 0 },
                },
              },
            },
            ...count(900).map((index) => set(40, `f${String(999 - index)}`, whole(1))),
            ...move(crowd.random, missing),
          ],
          RefusalReason.objectMissing,
        ),
    },
    {
      name: "change 40 cards of 1,000 writers in each of 32 edits",
      run: (world, crowd) =>
        setTogether(world, crowd, 32, (random) =>
          count(40).map((index) => set(index, "f001", whole(random(20_000 * unit)))),
        ),
    },
  ],
});

const idle = define({
  name: "idle",
  start: { objects: 100, tabs: 2 },
  prepare: (world) => openRoom(world, 100),
  steps: [
    {
      name: "nobody does anything for an hour",
      passesMs: 3_600_000,
      isQuiet: true,
      run: (world) => world.pass(60 * 60 * 1000),
    },
    {
      name: "everybody leaves, and an hour passes",
      passesMs: 3_600_000,
      isQuiet: true,
      run: async (world) => {
        await world.leave();
        await world.pass(60 * 60 * 1000);
      },
    },
  ],
});

const restart = define({
  name: "restart",
  start: { objects: 100, tabs: 2 },
  prepare: async (world) => {
    const room = await openRoom(world, 100);

    for (const index of count(100)) {
      await world.change(room.ann, move(room.random, index));
    }

    return room;
  },
  steps: [
    { name: "stop the server", run: (world) => world.stopServer() },
    {
      name: "it starts again, and two people come back",
      run: async (world) => {
        await world.startServer();
        await world.comeBack();
      },
    },
    {
      name: "move one object",
      run: (world, { ann, random }) => world.change(ann, move(random, 0)),
    },
  ],
});

const again = define({
  name: "again",
  start: { objects: 100, tabs: 2 },
  prepare: async (world) => {
    const room = await openRoom(world, 100);

    await world.stopServer();
    await world.write([{ author: "visitor", changes: [create(room.random, 100)] }]);

    return room;
  },
  steps: [
    {
      name: "one person makes 40 edits, and the server starts, looks for them and saves them",
      run: (world, { random, ann }) =>
        world.afterStop(count(40).map((index) => ({ tab: ann, changes: move(random, index) }))),
    },
  ],
});

const small = define({
  name: "small",
  start: { objects: 0, tabs: 2 },
  prepare: async (world): Promise<Room> => {
    await world.startServer();

    return { random: newRandom(), ann: await world.openTab(), bob: await world.openTab() };
  },
  steps: [
    {
      name: "create 400 objects in one edit",
      run: (world, { ann, random }) => fill(world, ann, random, { objects: 400, perEdit: 400 }),
    },
    {
      name: "move 10 objects, one by one",
      run: async (world, { bob, random }) => {
        for (const index of count(10)) {
          await world.change(bob, move(random, index * 40));
        }
      },
    },
  ],
});

const largest = define({
  name: "largest",
  start: { objects: 0, tabs: 2 },
  prepare: async (world): Promise<Room> => {
    await world.startServer();

    return { random: newRandom(), ann: await world.openTab(), bob: await world.openTab() };
  },
  steps: [
    {
      name: "create 10,000 objects in 25 edits",
      run: (world, { ann, random }) => fill(world, ann, random, { objects: 10_000, perEdit: 400 }),
    },
    {
      name: "move 10 objects, one by one",
      run: async (world, { bob, random }) => {
        for (const index of count(10)) {
          await world.change(bob, move(random, index * 1000));
        }
      },
    },
    {
      name: "a new person opens 10,000 objects",
      run: async (world) => {
        await world.openTab();
      },
    },
    {
      name: "restart the server, and three people come back",
      run: async (world) => {
        await world.stopServer();
        await world.startServer();
        await world.comeBack();
      },
    },
    {
      name: "refuse 10 edits on 10,000 objects",
      run: (world, { ann, random }) => refuse(world, ann, random, 10),
    },
  ],
});

async function moveEach(world: World, { random, ann }: Room, start: number): Promise<void> {
  for (const index of count(25)) {
    await world.change(ann, move(random, start + index * 400));
  }
}

const snapshot = define({
  name: "snapshot",
  start: { objects: 10_000, tabs: 2 },
  takesSnapshots: true,
  prepare: async (world): Promise<Room> => {
    const random = newRandom();

    await world.write(
      count(100).map((edit) => ({
        author: "visitor",
        changes: count(100).map((index) => create(random, edit * 100 + index)),
      })),
    );
    await world.startServer();

    return { random, ann: await world.openTab(), bob: await world.openTab() };
  },
  steps: [
    {
      name: "move 25 objects, one by one, while a snapshot is taken and checked",
      run: async (world, room) => {
        await moveEach(world, room, 0);
        await world.untilSnapshot();
      },
    },
    {
      name: "move 25 others, one by one, without a snapshot",
      run: (world, room) => moveEach(world, room, 200),
    },
  ],
});

export type OpenStep = {
  name: string;
  passesMs: number;
  isQuiet: boolean;
  run: () => Promise<void>;
};

export type AnyWorkload = {
  name: string;
  start: Start;
  takesSnapshots: boolean;
  open: (world: World) => Promise<Array<OpenStep>>;
};

export const pack = <State>({
  name,
  start,
  takesSnapshots = false,
  prepare,
  steps,
}: Workload<State>): AnyWorkload => ({
  name,
  start,
  takesSnapshots,
  open: async (world) => {
    const state = await prepare(world);

    return steps.map((step) => ({
      name: step.name,
      passesMs: step.passesMs ?? 0,
      isQuiet: step.isQuiet ?? false,
      run: () => step.run(world, state),
    }));
  },
});

export const workloads = [
  pack(open),
  pack(edit),
  pack(batch),
  pack(crowded),
  pack(idle),
  pack(restart),
  pack(again),
  pack(small),
  pack(largest),
  pack(snapshot),
];
