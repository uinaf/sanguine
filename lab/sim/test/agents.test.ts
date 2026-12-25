import type { Sender } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { type Canvas, decide, empty, type Task } from "../src/canvas.ts";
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

test("the judge lets no agent overwrite what it has not seen", () => {
  const moved = after([ann, work("create")], [bot, start], [ann, work("move")]);

  const by = (act: "move" | "delete", seen: number, countsIn = "history") =>
    says(moved, bot, work(act, { run: 2, seen, countsIn }));

  expect([by("move", 2), by("delete", 2)]).toEqual(["changed", "changed"]);
  expect(by("move", 3)).toBe("saved by Bot in run 2 for Ann");
  expect(by("move", 4), "above the head").toBe("changed");
  expect(by("move", 3, ""), "in no history").toBe("changed");
  expect(says(moved, ann, work("move"))).toBe("saved by Ann");
});
