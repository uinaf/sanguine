import { threadId } from "node:worker_threads";

import { compare } from "../src/compare.ts";
import type { Core } from "../src/core.ts";
import { generate } from "../src/generate.ts";
import { openCore as openFixture } from "./fixture-core.ts";

const firstInputOf = (seed: number): Uint8Array => {
  let first = new Uint8Array();
  let count = 0;

  compare(
    () => {
      const core = openFixture();

      return {
        step: (input) => {
          first = count === 0 ? Uint8Array.from(input) : first;
          count += 1;

          return core.step(input);
        },
      };
    },
    generate(seed, 40),
  );

  return first;
};

let hasSeedOne: boolean | undefined;

const hangsBehindSeedOne = (): Core => ({
  step: (input) => {
    hasSeedOne ??= Buffer.compare(input, firstInputOf(1)) === 0;

    while (!hasSeedOne) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }

    return new Uint8Array();
  },
});

/** Breaks the thread that compares it. */
export const openCore = (how?: string): Core => {
  if (threadId === 0) {
    throw new Error("this core must not run in the main thread");
  }

  if (how === "hangs_behind_seed_one") {
    return hangsBehindSeedOne();
  }

  if (how === "ends_the_thread") {
    process.exit(0);
  }

  throw new Error("this core cannot open");
};
