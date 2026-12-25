import type { Sender } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { type Canvas, decide, empty, type Task } from "../src/canvas.ts";
import { changesOf } from "../src/tab.ts";

const ann: Sender = { id: "Ann" };
const bot: Sender = { id: "Bot", agent: { personId: "Ann" } };

const work = (
  act: "create" | "move" | "delete",
  { run = 0, seen = 0, seenIn = "history" } = {},
): Task => ({
  ...{ run, seenIn },
  changes: changesOf(act, 1, 1).map((change) => ({ ...change, seenUpTo: seen })),
});

const start: Task = {
  ...{ changes: [], run: 0, seenIn: "" },
  request: { kind: { case: "startRun", value: { name: "edit 2", plannedObjects: 0 } } },
};

const stop = (run: number): Task => ({
  ...{ changes: [], run: 0, seenIn: "" },
  request: { kind: { case: "endRun", value: { run, reason: 2 } } },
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

test("the judge lets no agent overwrite what it has not seen", () => {
  const moved = after([ann, work("create")], [bot, start], [ann, work("move")]);

  const by = (act: "move" | "delete", seen: number, seenIn = "history") =>
    says(moved, bot, work(act, { run: 2, seen, seenIn }));

  expect([by("move", 2), by("delete", 2)]).toEqual(["changed", "changed"]);
  expect(by("move", 3)).toBe("saved by Bot in run 2 for Ann");
  expect(by("move", 4), "above the head").toBe("changed");
  expect(by("move", 3, ""), "in no history").toBe("changed");
  expect(says(moved, ann, work("move"))).toBe("saved by Ann");
});
