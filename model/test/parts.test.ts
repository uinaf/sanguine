import { expect, test } from "vite-plus/test";

import { nameOf, sourcesOf } from "../src/check.ts";
import { verifyRange } from "../src/verify-range.ts";

test("the five CI jobs compare every fixed case and seed exactly once", () => {
  const plan = { ...verifyRange, fixed: true, steps: 60 };
  const all = sourcesOf(plan).map(nameOf);

  const parts = [1, 2, 3, 4, 5].flatMap((index) =>
    sourcesOf({ ...plan, part: { index, total: 5 } }).map(nameOf),
  );

  expect(parts.toSorted()).toEqual(all.toSorted());
});
