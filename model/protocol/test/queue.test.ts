import { expect, test } from "vite-plus/test";
import { queueCases } from "../queue/cases.ts";
import { queueModel } from "../queue/model.ts";
import { guards } from "../queue/state.ts";
import { queueStories } from "../queue/stories.ts";
import { testCases } from "./cases.ts";

testCases(queueCases, queueStories, guards);

test("after a crash the saved position holds until the canvas catches up", () => {
  const model = queueModel({
    own: [
      { name: "start", kind: "start" },
      { name: "old", kind: "older undo", state: "saved, and its entry is not there", run: 1 },
    ],
    tab: [],
    later: [],
    closes: "before",
    isOurs: true,
    hasRoom: true,
    without: new Set(),
    budget: {
      drop: 0,
      jump: 1,
      copy: 0,
      pass: 0,
      behind: 0,
      restore: 0,
      forget: 0,
      cancel: 0,
      others: 0,
      older: 0,
    },
  });

  const state = {
    ...model.start,
    hasLooked: true,
    log: [...model.start.log, { name: "old", undoes: 1 }],
  };

  const steps = [...model.steps(state)];
  expect(steps.map(({ name }) => name)).toEqual([
    "the page gets the entry of old",
    "the page comes back after a long time and gets the whole canvas",
  ]);

  for (const { next } of steps) {
    expect([...model.steps(next)].map(({ name }) => name)).toContain("the page sends start");
  }
});
