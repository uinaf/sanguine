import { expect, test } from "vite-plus/test";

import { readView } from "../src/core.ts";
import { openModel } from "../src/model.ts";
import type { Change } from "../src/messages.ts";
import { make, move, remove } from "../src/placing.ts";
import { Run } from "../src/run.ts";
import { ann, ben, bot, each, runsOf, set, Story } from "../src/story.ts";

type Done = readonly [who: "A" | "Ben", change: Change];

const parentsAfterUndo = (before: ReadonlyArray<Change>, done: ReadonlyArray<Done>) => {
  const run = new Run(openModel());
  const { edit, undo } = new Story();
  const agent = bot(1);

  const edits = done.map(([who, change], at) =>
    edit(who === "A" ? agent : ben, { ...change, seenUpTo: 2 + at }),
  );

  const ops = [...runsOf(agent), ...each(edit(ann, ...before), ...edits, undo(ann, 1))];

  for (const op of ops) {
    for (const sent of run.plan(op).inputs) {
      run.send(sent);
    }
  }

  expect(run.log).toHaveLength(ops.length / 2);

  const { objects } = readView(run.core, "confirmed");

  return Object.fromEntries(objects.map(({ id, place }) => [id, place.parentId]));
};

test("a frame of the run comes back, because a card of somebody else was in it", () => {
  expect(
    parentsAfterUndo(
      [make("P")],
      [
        ["A", make("F")],
        ["Ben", move("P", "", "F")],
        ["A", remove("P", "F")],
        ["A", remove("F")],
      ],
    ),
  ).toEqual({ F: "", P: "F" });
});

test("the last move goes home, and the one that it blocks stays", () => {
  expect(
    parentsAfterUndo(
      [make("Q"), make("P", "Q")],
      [
        ["A", move("P", "Q", "")],
        ["Ben", move("Q", "", "P")],
        ["A", move("Q", "P", "")],
        ["A", set("P", "x")],
      ],
    ),
  ).toEqual({ P: "", Q: "P" });
});
