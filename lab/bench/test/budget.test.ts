import { expect, test } from "vite-plus/test";

import { accept, type Budget, compareWithBudget } from "../budget.ts";

const budget: Budget = {
  edit: {
    "move a card": { why: "the first numbers", counts: { "disk syncs": 1, messages: 3 } },
    "delete a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
  },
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
    edit: {
      "move a card": {
        why: "a move also tells the presence",
        counts: { "disk syncs": 1, messages: 4 },
      },
      "delete a card": { why: "the first numbers", counts: { "disk syncs": 1 } },
    },
  });
});
