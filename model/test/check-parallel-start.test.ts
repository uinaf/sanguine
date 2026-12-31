import { mkdtemp, rm } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";

import { beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";

import { checkParallel } from "../src/check-parallel.ts";

const { started, limit } = vi.hoisted(() => ({
  started: new Array<Worker>(),
  limit: { threads: Infinity },
}));

vi.mock(import("node:worker_threads"), async (importOriginal) => {
  const original = await importOriginal();

  return {
    ...original,
    Worker: class extends original.Worker {
      constructor(...given: ConstructorParameters<typeof Worker>) {
        if (started.length === limit.threads) {
          throw new Error("no more threads");
        }

        super(...given);
        started.push(this);
      }
    },
  };
});

beforeEach(() => {
  started.length = 0;
  limit.threads = Infinity;
  vi.unstubAllEnvs();
});

const core = join(import.meta.dirname, "late-core.ts");

const plan = { seed: 1, sequences: 8, steps: 40, fixed: false };

test("the default limits the number of threads even on a large machine", async () => {
  const result = await checkParallel(core, plan);

  expect(result.passed.seeds).toBe(plan.sequences);
  expect(started).toHaveLength(Math.min(4, availableParallelism()));
});

test("an explicit job count can exceed the default", async () => {
  const result = await checkParallel(core, plan, 5);

  expect(result.passed.seeds).toBe(plan.sequences);
  expect(started).toHaveLength(5);
});

test("the threads that started end when another one cannot start", async () => {
  limit.threads = 2;

  await expect(checkParallel(core, plan, 3)).rejects.toThrow("no more threads");
  expect(started.map(({ threadId }) => threadId)).toEqual([-1, -1]);
});

const late = "thread 2 failed: too late to be seen. It still owed: a clean end";

const runWithLateError = async (how: "is good" | "differs", sequences: number) => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-late-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "thread-2-has-ended");
  vi.stubEnv("BREAK", `${how} until ${file}`);
  const run = checkParallel(core, { ...plan, sequences }, 2);

  started[1]?.once("exit", () => {
    writeFileSync(file, "");
  });

  return run.then(
    ({ found, troubles }) => ({ found: found?.source, troubles }),
    (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
  );
};

test.for([2, 3])(
  "a thread that breaks while another one works fails %d good seeds",
  async (count) => {
    expect(await runWithLateError("is good", count)).toEqual({ error: late });
  },
);

test("a difference does not hide that another thread broke before", async () => {
  expect(await runWithLateError("differs", 2)).toEqual({
    found: { tag: "seed", seed: 1 },
    troubles: [late],
  });
});

const runInOrder = async (first: 2 | 3) => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-turns-"));
  onTestFinished(() => rm(folder, { recursive: true }));

  const lets = (seed: number): void => {
    writeFileSync(join(folder, String(seed)), "");
  };

  vi.stubEnv("BREAK", `takes turns until ${folder}`);
  const run = checkParallel(core, { ...plan, sequences: 3 }, 3);

  started[1]?.once("exit", () => {
    lets(first === 2 ? 3 : 1);
  });

  started[2]?.on("message", (message: object) => {
    if ("found" in message) {
      lets(first === 3 ? 2 : 1);
    }
  });

  lets(first);

  return run;
};

test.for([2, 3] as const)(
  "a difference and a broken thread are both reported when seed %d ends first",
  async (first) => {
    const { found, passed, troubles } = await runInOrder(first);

    expect(found?.source).toEqual({ tag: "seed", seed: 3 });
    expect(passed.seeds).toBe(1);
    expect(troubles).toEqual(["thread 2 failed: it ended with code 17. It still owed: Seed 2"]);
  },
);
