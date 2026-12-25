import { expect, test } from "vite-plus/test";

import { accept, type Budget, compareWithBudget, findGone, remove } from "../budget.ts";

const budget: Budget = {
  mostBytesOfTheCore: { plain: 400, brotli: 100 },
  workloads: {
    edit: {
      "move a card": { why: "the first numbers", counts: { "disk syncs": 1, messages: 3 } },
      "delete a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
    },
  },
  removed: { "edit, copy a card": "nobody can copy a card any more" },
};

test("a count that goes up or down is named with its step and both numbers", () => {
  const now = {
    edit: {
      "move a card": { "disk syncs": 2, messages: 2 },
      "delete a card": { "disk syncs": 1 },
    },
  };

  expect(compareWithBudget(budget, now)).toEqual([
    { step: "edit, move a card", count: "disk syncs", old: 1, new: 2 },
    { step: "edit, move a card", count: "messages", old: 3, new: 2 },
  ]);
});

test("a step or a count that only one side has is a change", () => {
  const now = {
    edit: { "move a card": { "disk syncs": 1, messages: 3, bytes: 0 }, "add a card": { bytes: 9 } },
  };

  expect(compareWithBudget(budget, now)).toEqual([
    { step: "edit, move a card", count: "bytes", old: undefined, new: 0 },
    { step: "edit, delete a card", count: "disk syncs", old: 1, new: undefined },
    { step: "edit, add a card", count: "bytes", old: undefined, new: 9 },
  ]);
});

test("only a step that changed gets the new reason", () => {
  const now = {
    edit: {
      "move a card": { "disk syncs": 1, messages: 4 },
      "delete a card": { "disk syncs": 1 },
    },
  };

  expect(accept(budget, now, "a move also tells the presence")).toEqual({
    ...budget,
    workloads: {
      edit: {
        "move a card": {
          why: "a move also tells the presence",
          counts: { "disk syncs": 1, messages: 4 },
        },
        "delete a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
      },
    },
  });
});

test("a step or a count that nobody counted is found, and stays until somebody takes it out", () => {
  const now = { edit: { "move a card": { messages: 3 } } };

  expect(findGone(budget, now)).toEqual(["edit, move a card: disk syncs", "edit, delete a card"]);
  expect(findGone(remove(budget, "edit, delete a card", "cards stay for ever"), now)).toEqual([
    "edit, move a card: disk syncs",
  ]);
});

test("what is taken out leaves its reason, and nothing else changes", () => {
  expect(remove(budget, "edit, delete a card", "cards stay for ever")).toEqual({
    ...budget,
    workloads: { edit: { "move a card": budget.workloads["edit"]?.["move a card"] } },
    removed: { ...budget.removed, "edit, delete a card": "cards stay for ever" },
  });
  expect(
    remove(budget, "edit, move a card: messages", "nobody sends messages").workloads["edit"],
  ).toEqual({
    "move a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
    "delete a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
  });
});
