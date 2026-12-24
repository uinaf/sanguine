import { join } from "node:path";
import type { Worker } from "node:worker_threads";

import { expect, test, vi } from "vite-plus/test";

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

test("the threads that started end when another one cannot start", async () => {
  const fixture = join(import.meta.dirname, "fixture-core.ts");
  const plan = { seed: 1, sequences: 8, steps: 40, fixed: false };

  await expect(checkParallel(fixture, undefined, plan, 3)).rejects.toThrow("no more threads");
  expect(started.map(({ threadId }) => threadId)).toEqual([-1, -1]);
});
