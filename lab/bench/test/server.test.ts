import { expect, test } from "vite-plus/test";

import type { Inside } from "../orders.ts";
import { addUp } from "../server.ts";

const ended: Inside = {
  ...{ allocations: 10, peakKiB: 500, rows: 3, transactions: 2, clockMs: 1000, held: 0 },
  load: { cpuMs: 200, keptKiB: 0, peakKiB: 9000 },
};

const next: Inside = {
  ...{ allocations: 5, peakKiB: 400, rows: 1, transactions: 5, clockMs: 2000, nextMs: 7, held: 0 },
  load: { cpuMs: 50, keptKiB: 3000, peakKiB: 8000 },
};

test("a server that restarts keeps its sums and the higher of its two peaks", () => {
  expect(addUp(ended, next)).toEqual({
    ...{
      allocations: 15,
      peakKiB: 500,
      rows: 4,
      transactions: 7,
      clockMs: 2000,
      nextMs: 7,
      held: 0,
    },
    load: { cpuMs: 250, keptKiB: 3000, peakKiB: 9000 },
  });
});
