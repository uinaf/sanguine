import type { Sender } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { type Canvas, decide, empty, sayCanvas, type Task } from "../src/canvas.ts";
import { withoutTab } from "../src/shrink.ts";
import { senderOf, type Story } from "../src/story.ts";
import { changesOf } from "../src/tab.ts";

const ann: Sender = { id: "Ann" };
const bot: Sender = { id: "Bot", agent: { personId: "Ann" } };

const work = (
  act: "create" | "move" | "delete",
  { run = 0, seen = 0, countsIn = "history" } = {},
): Task => ({
  ...{ run, countsIn },
  changes: changesOf(act, 1, 1).map((change) => ({ ...change, seenUpTo: seen })),
});

const changesIn = (act: "create" | "move") => ({ changes: work(act).changes });

const createCard = (card: number, id: number): Task => ({
  ...work("create"),
  changes: changesOf("create", card, id).map((change) => ({ ...change, seenUpTo: 0 })),
});

const moveCard = (card: number, id: number): Task => ({
  ...work("move"),
  changes: changesOf("move", card, id).map((change) => ({ ...change, seenUpTo: 0 })),
});

const start: Task = {
  ...{ changes: [], run: 0, countsIn: "" },
  request: { kind: { case: "startRun", value: { name: "edit 2", plannedObjects: 0 } } },
};

const stop = (run: number, reason = 2): Task => ({
  ...{ changes: [], run: 0, countsIn: "" },
  request: { kind: { case: "endRun", value: { run, reason } } },
});

function after(...steps: ReadonlyArray<[sender: Sender, task: Task]>): Canvas {
  return steps.reduce((canvas, [sender, task]) => {
    const decision = decide(canvas, { sender, task });

    return decision.ok ? decision.canvas : expect.fail([...decision.reasons].join());
  }, empty);
}

const says = (canvas: Canvas, sender: Sender, task: Task): string => {
  const decision = decide(canvas, { sender, task });

  return decision.ok ? `saved by ${decision.author}` : [...decision.reasons].join();
};

test("the judge lets nothing of a run be saved after its end", () => {
  const open = after([ann, work("create")], [bot, start]);
  const own = work("move", { run: 2, seen: 2 });

  expect(says(open, bot, own)).toBe("saved by Bot in run 2 for Ann");
  expect(says(open, bot, { ...own, run: 0 })).toBe("runEnded");
  expect(says(open, ann, own)).toBe("runEnded");

  const over = after([ann, work("create")], [bot, start], [ann, stop(2)]);

  expect(says(over, bot, own)).toBe("runEnded");
  expect(says(over, ann, stop(2))).toBe("runEnded");
});

test("the judge takes no request with changes, and no end for a reason that nobody knows", () => {
  const open = after([ann, work("create")], [bot, start]);

  expect(says(open, bot, { ...start, ...changesIn("create") })).toBe("unknownKind");
  expect(says(open, bot, { ...stop(2), ...changesIn("move") }), "also without a run").toBe(
    "unknownKind",
  );
  expect([0, 1, 2, 3, 99].map((reason) => says(open, ann, stop(2, reason)))).toEqual([
    ...["unknownKind", "saved by Ann", "saved by Ann", "saved by Ann", "unknownKind"],
  ]);
});

test.each<[what: string, story: Partial<Story>, gone: number, left: ReadonlyArray<Sender>]>([
  [
    "the first page of the agent",
    { tabs: 3, authors: [1, 1, 3], agents: [3, 0, 0] },
    1,
    [{ id: "Ann", agent: { personId: "Bo" } }, { id: "Bo" }],
  ],
  [
    "the person of the agent",
    { tabs: 2, agents: [0, 1] },
    1,
    [{ id: "Ann", agent: { personId: "Bo" } }],
  ],
  [
    "the first page, when the agent is the author of the second",
    { tabs: 2, authors: [2, 1], agents: [2, 0] },
    1,
    [{ id: "Ann", agent: { personId: "Bo" } }],
  ],
  ["the agent", { tabs: 2, agents: [0, 1] }, 2, [{ id: "Ann" }]],
  [
    "somebody else",
    { tabs: 3, agents: [0, 0, 2] },
    1,
    [{ id: "Ann" }, { id: "Bo", agent: { personId: "Ann" } }],
  ],
])("a smaller story without %s keeps who does what", (_, rest, gone, left) => {
  const story: Story = {
    ...{ seed: 1, tabs: 1, servers: 1, last: 1, lasts: 1000, calm: true, steps: [] },
    ...rest,
  };

  const smaller = withoutTab(story, gone);

  expect(left.map((_sender, index) => senderOf(smaller, index + 1))).toEqual(left);
  expect(smaller.tabs).toBe(left.length);
});

test("the judge takes work in a run only with the history in which the run began", () => {
  const open = after([ann, work("create")], [bot, start]);

  for (const countsIn of ["", "another history"]) {
    const own = work("move", { run: 2, seen: 2, countsIn });

    expect(says(open, bot, own), `the history "${countsIn}"`).toBe("runEnded");
    expect(says(open, bot, { ...stop(2), run: 2, countsIn })).toBe("runEnded");
    expect(says(open, ann, { ...own, run: 0 }), "a person acts in no run").toBe("saved by Ann");
  }

  expect(says(open, bot, work("move", { run: 2, seen: 2 }))).toBe("saved by Bot in run 2 for Ann");
});

test("the judge lets no agent overwrite what it has not seen", () => {
  const moved = after([ann, work("create")], [bot, start], [ann, work("move")]);

  const by = (act: "move" | "delete", seen: number, countsIn = "history") =>
    says(moved, bot, work(act, { run: 2, seen, countsIn }));

  expect([by("move", 2), by("delete", 2)]).toEqual(["changed", "changed"]);
  expect(by("move", 3)).toBe("saved by Bot in run 2 for Ann");
  expect(by("move", 4), "above the head").toBe("changed");
  expect(says(moved, ann, work("move"))).toBe("saved by Ann");
});

const undo = (run: number): Task => ({
  ...{ changes: [], run: 0, countsIn: "" },
  request: { kind: { case: "undoRun", value: { run } } },
});

const set = (name: string, value: string, run = 0, seenUpTo = 0): Task => ({
  ...{ run, countsIn: "history" },
  changes: [
    {
      seenUpTo,
      kind: {
        case: "setField",
        value: { objectId: "card", field: { name, value: { kind: { case: "text", value } } } },
      },
    },
  ],
});

const card: Task = {
  ...{ run: 0, countsIn: "" },
  changes: [
    {
      seenUpTo: 0,
      kind: {
        case: "create",
        value: {
          ...{
            objectId: "card",
            type: "card",
            place: { parentId: "", order: Uint8Array.of(128) },
            point: { x: 0, y: 0 },
          },
          fields: [
            { name: "week", value: { kind: { case: "text", value: "10" } } },
            { name: "title", value: { kind: { case: "text", value: "A" } } },
          ],
        },
      },
    },
  ],
};

test("the judge undoes a run as the example of SPEC.md says", () => {
  const cat: Sender = { id: "Cat", agent: { personId: "Ben" } };

  const before = after(
    [ann, card],
    [bot, start],
    [cat, start],
    [ann, set("week", "20")],
    [bot, set("title", "B", 2, 3)],
    [bot, set("week", "21", 2, 5)],
    [bot, set("week", "22", 2, 5)],
    [bot, set("color", "red", 2, 7)],
  );

  const undone = decide(before, { sender: { id: "Ben" }, task: undo(2) });

  if (!undone.ok) {
    expect.fail([...undone.reasons].join());
  }

  expect(undone.stored).toEqual([
    "color of card goes back to nothing",
    "title of card goes back to A by Ann",
    "week of card goes back to 20 by Ann",
  ]);
  expect(sayCanvas(undone.canvas)).toBe(
    'card card in "" at 128 by Ann, on 0, 0 by Ann { title: A by Ann, week: 20 by Ann }',
  );

  for (const [name, seen, answer] of [
    ["week", 8, "changed"],
    ["color", 8, "changed"],
    ["size", 8, "changed"],
    ["color", 9, "saved by Cat in run 3 for Ben"],
  ] as const) {
    expect(says(undone.canvas, cat, set(name, "30", 3, seen)), `${name} at ${seen}`).toBe(answer);
  }

  expect(says(undone.canvas, bot, set("week", "1", 2, 9))).toBe("runEnded");
  expect(decide(undone.canvas, { sender: ann, task: undo(2) })).toMatchObject({ undoneAt: 9 });
});

test("the judge leaves what somebody else changed or deleted after the run", () => {
  const steps = [
    [ann, card],
    [bot, start],
    [bot, set("week", "20", 2, 2)],
    [bot, set("title", "B", 2, 2)],
    [ann, set("week", "20")],
  ] as const;

  const storedAfter = (...more: ReadonlyArray<[sender: Sender, task: Task]>) => {
    const decision = decide(
      after(...steps.map(([by, task]): [Sender, Task] => [by, task]), ...more),
      {
        ...{ sender: ann, task: undo(2) },
      },
    );

    return decision.ok ? decision.stored : [...decision.reasons];
  };

  expect(storedAfter()).toEqual([
    "title of card goes back to A by Ann",
    "week of card stays, changed, by Ann",
  ]);

  const remove: Task = {
    ...{ run: 0, countsIn: "" },
    changes: [
      {
        seenUpTo: 0,
        kind: { case: "delete", value: { objectId: "card", from: { parentId: "" } } },
      },
    ],
  };

  expect(storedAfter([ann, remove])).toEqual(["card stays deleted"]);
});

test("the judge refuses an undo of a run that is not there", () => {
  const made = after([bot, start], [bot, { ...card, run: 1, countsIn: "history" }]);

  expect(says(made, ann, undo(1))).toBe("saved by Ann");
  expect(says(made, ann, undo(7))).toBe("runMissing");
});

test("the judge names the run for a made card that stays held, also when somebody else wrote it", () => {
  const made = after(
    [bot, start],
    [bot, { ...createCard(2, 1), run: 1, countsIn: "history" }],
    [ann, moveCard(2, 2)],
  );

  const decision = decide(made, { sender: ann, task: undo(1) }, new Set(["card 2"]));

  if (!decision.ok) {
    expect.fail([...decision.reasons].join());
  }

  expect(decision.stored).toEqual(["card 2 stays, held, by Bot in run 1 for Ann"]);
});
