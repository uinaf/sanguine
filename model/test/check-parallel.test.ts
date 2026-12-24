import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import { checkParallel } from "../src/check-parallel.ts";
import { openCore } from "./fixture-core.ts";

const fixture = join(import.meta.dirname, "fixture-core.ts");
const plan = { seed: 1, sequences: 8, steps: 40, fixed: false };

test("several threads count what one thread counts", async () => {
  const { coverage, passed, found } = check(() => openCore(), plan);
  const parallel = await checkParallel(fixture, undefined, plan, 3);

  expect(found).toBeNull();
  expect(parallel.found).toBeNull();
  expect(parallel.passed).toEqual(passed);
  expect(parallel.coverage.totals()).toEqual(coverage.totals());
});

test("several threads give the first failure of the plan, and the same short sequence", async () => {
  const wrong = "deleted_id_returns";
  const { found, passed } = check((attempt) => openCore(wrong, attempt), plan);
  const parallel = await checkParallel(fixture, wrong, plan, 3);

  expect(found).not.toBeNull();
  expect(parallel.found).toEqual(found);
  expect(parallel.passed).toEqual(passed);
});

test.for([
  ["the sequences behind it", false],
  ["the case that starts first", true],
] as const)("a failure does not wait for %s", async ([, fixed]) => {
  const broken = join(import.meta.dirname, "broken-core.ts");
  const wrong = "hangs_behind_seed_one";
  const { found, passed } = await checkParallel(broken, wrong, { ...plan, fixed }, 3);

  expect(found?.source).toEqual({ tag: "seed", seed: 1 });
  expect(passed.seeds).toBe(0);
});

test.for([
  ["broken-core.ts", "cannot_open", "this core cannot open"],
  ["broken-core.ts", "ends_the_thread", "the thread ended without an answer"],
  ["no-such-core.ts", undefined, "Cannot find module"],
] as const)("a thread that breaks names its sequence: %s, %s", async ([name, wrong, message]) => {
  await expect(
    checkParallel(join(import.meta.dirname, name), wrong, plan, 3),
  ).rejects.toMatchObject({
    source: { tag: "seed", seed: 1 },
    message: expect.stringContaining(message),
  });
});
