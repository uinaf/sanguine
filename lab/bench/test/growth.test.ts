import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { Budget } from "../budget.ts";

const mostMore = 5;

test("a move costs a tab the same on 400 and on 10,000 objects", async () => {
  const text = await readFile(join(import.meta.dirname, "../budget.json"), "utf8");
  const { workloads } = parse(Budget, JSON.parse(text));

  const [few, many] = ["small", "largest"].map(
    (name) =>
      workloads[name]?.["move 10 objects, one by one"]?.counts["allocations in the tabs' cores"],
  );

  expect(few).toBeGreaterThan(0);
  expect(many).toBeGreaterThan(0);
  expect((many ?? 0) - (few ?? 0)).toBeLessThanOrEqual(mostMore);
});
