import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { check } from "../src/check.ts";
import { checkParallel } from "../src/check-parallel.ts";
import { openModel } from "../src/model.ts";
import { stopsAtLargeInputs } from "./late-core.ts";

const broken = join(import.meta.dirname, "broken-core.ts");
const late = join(import.meta.dirname, "late-core.ts");
const plan = { seed: 1, sequences: 8, steps: 40, fixed: false };

const breakWith = (how: string): void => {
  vi.stubEnv("BREAK", how);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
};

test("several threads count what one thread counts", async () => {
  const { coverage, passed, found } = await check(openModel, plan);
  const parallel = await checkParallel(late, plan, 3);

  expect(found).toBeNull();
  expect(parallel.found).toBeNull();
  expect(parallel.passed).toEqual(passed);
  expect(parallel.coverage.totals()).toEqual(coverage.totals());
});

test("several threads give the first failure of the plan, and the same short sequence", async () => {
  breakWith("stops at large inputs");
  const later = { ...plan, seed: 57 };
  const { found, passed } = await check(stopsAtLargeInputs, later);
  const parallel = await checkParallel(late, later, 3);

  expect(found?.source).toEqual({ tag: "seed", seed: 59 });
  expect(parallel.found).toEqual(found);
  expect(parallel.passed).toEqual(passed);
});

test("a failure does not wait for the sequences behind it", async () => {
  breakWith("hangs_behind_seed_one");
  const { found, passed, troubles } = await checkParallel(broken, plan, 3);

  expect(found?.source).toEqual({ tag: "seed", seed: 1 });
  expect(passed.seeds).toBe(0);
  expect(troubles).toEqual([]);
});

const endOf = async (wrong: string, waitMs?: number, sequences = 1): Promise<string> => {
  breakWith(wrong);

  try {
    await checkParallel(late, { ...plan, sequences }, 1, waitMs);

    return "a clean run";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

test("an error after the last answer fails the run", async () => {
  expect(await endOf("throws")).toBe(
    "thread 1 failed: too late to be seen. It still owed: a clean end",
  );
});

test("a code that is not 0 after the last answer fails the run", async () => {
  expect(await endOf("exits")).toBe(
    "thread 1 failed: it ended with code 17. It still owed: a clean end",
  );
});

test("a thread that hangs after its last answer fails the run", async () => {
  expect(await endOf("hangs", 200)).toBe(
    "thread 1 failed: it did not end within 200 ms. It still owed: a clean end",
  );
});

test("a thread that hangs between two answers fails the run", async () => {
  expect(await endOf("hangs", 200, 2)).toBe(
    "thread 1 failed: it did not start Seed 2 within 200 ms. It still owed: a clean end",
  );
});

test.for([
  ["cannot_open", "this core cannot open"],
  ["ends_the_thread", "it ended with code 0. It still owed: Seed 1"],
] as const)("a thread that breaks names its sequence: %s", async ([wrong, message]) => {
  breakWith(wrong);

  await expect(checkParallel(broken, plan, 3)).rejects.toMatchObject({
    source: { tag: "seed", seed: 1 },
    message: expect.stringContaining(message),
  });
});

test("a core that is not there fails the run", async () => {
  const missing = join(import.meta.dirname, "no-such-core.ts");

  await expect(checkParallel(missing, plan, 3)).rejects.toThrow("Cannot find module");
});
