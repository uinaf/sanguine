import { threadId } from "node:worker_threads";

import type { Core } from "../src/core.ts";
import { openCore as openFixture } from "./fixture-core.ts";

/** Breaks the thread that compares it, and never the answers. */
export const openCore = (how?: string): Core => {
  if (threadId === 0) {
    throw new Error("this core must not run in the main thread");
  }

  if (how === "ends_the_thread") {
    process.exit(0);
  }

  if (how === "cannot_open") {
    throw new Error("this core cannot open");
  }

  return openFixture();
};
