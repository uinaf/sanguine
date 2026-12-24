import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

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

test("a failure does not wait for the sequences behind it", async () => {
  const broken = join(import.meta.dirname, "broken-core.ts");
  const { found, passed } = await checkParallel(broken, "hangs_behind_seed_one", plan, 3);

  expect(found?.source).toEqual({ tag: "seed", seed: 1 });
  expect(passed.seeds).toBe(0);
});

const endOf = async (wrong: string, endWithinMs?: number): Promise<string> => {
  const core = join(import.meta.dirname, "late-core.ts");
  const one = { ...plan, sequences: 1 };

  try {
    await checkParallel(core, wrong, one, 1, endWithinMs);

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

test("a difference does not hide that another thread broke before", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-late-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const core = join(import.meta.dirname, "late-core.ts");
  const two = { ...plan, sequences: 2 };
  const { found, troubles } = await checkParallel(core, join(folder, "has-thrown"), two, 2);

  expect(found?.source).toEqual({ tag: "seed", seed: 1 });
  expect(troubles).toEqual(["thread 2 failed: too late to be seen. It still owed: a clean end"]);
});

test.for([
  ["broken-core.ts", "cannot_open", "this core cannot open"],
  ["broken-core.ts", "ends_the_thread", "it ended with code 0. It still owed: Seed 1"],
  ["no-such-core.ts", undefined, "Cannot find module"],
] as const)("a thread that breaks names its sequence: %s, %s", async ([name, wrong, message]) => {
  await expect(
    checkParallel(join(import.meta.dirname, name), wrong, plan, 3),
  ).rejects.toMatchObject({
    source: { tag: "seed", seed: 1 },
    message: expect.stringContaining(message),
  });
});
