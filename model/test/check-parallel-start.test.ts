import { mkdtemp, rm } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Worker } from "node:worker_threads";

import { beforeEach, expect, onTestFinished, test, vi } from "vite-plus/test";

import { checkParallel } from "../src/check-parallel.ts";

const started = vi.hoisted((): Array<Worker> => []);

vi.mock(import("node:worker_threads"), async (importOriginal) => {
  const original = await importOriginal();

  return {
    ...original,
    Worker: class extends original.Worker {
      constructor(...given: ConstructorParameters<typeof Worker>) {
        if (started.length === 2) {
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
});

const plan = { seed: 1, sequences: 8, steps: 40, fixed: false };

test("the threads that started end when another one cannot start", async () => {
  const fixture = join(import.meta.dirname, "fixture-core.ts");

  await expect(checkParallel(fixture, undefined, plan, 3)).rejects.toThrow("no more threads");
  expect(started.map(({ threadId }) => threadId)).toEqual([-1, -1]);
});

const late = "thread 2 failed: too late to be seen. It still owed: a clean end";

const runWithLateError = async (how: "is good" | "differs", sequences: number) => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-late-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const file = join(folder, "thread-2-has-ended");
  const core = join(import.meta.dirname, "late-core.ts");
  const run = checkParallel(core, `${how} until ${file}`, { ...plan, sequences }, 2);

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
