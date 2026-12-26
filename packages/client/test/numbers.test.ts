import { expect, test } from "vite-plus/test";

import { patience } from "../src/budget.ts";

test.each([
  ["W6: 10 seconds without progress", patience.answerMs, 10_000],
  ["W6: a ping after 15 seconds without a message", patience.quietMs, 15_000],
])("the page has the number of the rule %s", (_, ours, inTheRule) => {
  expect(ours).toBe(inTheRule);
});
