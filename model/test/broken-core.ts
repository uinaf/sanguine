import { threadId } from "node:worker_threads";

import type { Core } from "../src/core.ts";
import { firstInputOf } from "./first-input.ts";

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
export const openCore = (): Core => {
  if (threadId === 0) {
    throw new Error("this core must not run in the main thread");
  }

  const how = process.env["BREAK"];

  if (how === "hangs_behind_seed_one") {
    return hangsBehindSeedOne();
  }

  if (how === "ends_the_thread") {
    process.exit(0);
  }

  throw new Error("this core cannot open");
};
