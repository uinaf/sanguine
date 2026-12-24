import { existsSync, writeFileSync } from "node:fs";
import { threadId } from "node:worker_threads";

import type { Core } from "../src/core.ts";
import { firstInputOf } from "./first-input.ts";
import { openCore as openFixture } from "./fixture-core.ts";

let isPlanned = false;

const later = (act: () => void): void => {
  if (!isPlanned) {
    isPlanned = true;
    setTimeout(act, 0);
  }
};

const throwLate = (): void => {
  throw new Error("too late to be seen");
};

const pause = (): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
};

let hasSeedOne: boolean | undefined;

const waitsForTheOther = (file: string): Core => {
  const core = openFixture();

  return {
    step: (input) => {
      hasSeedOne ??= Buffer.compare(input, firstInputOf(1)) === 0;

      if (!hasSeedOne) {
        later(() => {
          process.once("exit", () => {
            writeFileSync(file, "");
          });
          throwLate();
        });

        return core.step(input);
      }

      while (!existsSync(file)) {
        pause();
      }

      return new Uint8Array();
    },
  };
};

/** Answers well, and breaks its thread after the last answer. */
export const openCore = (how = ""): Core => {
  if (threadId === 0) {
    throw new Error("this core must not run in the main thread");
  }

  switch (how) {
    case "throws":
      later(throwLate);
      break;
    case "exits":
      later(() => process.exit(17));
      break;
    case "hangs":
      later(() => {
        for (;;) {
          pause();
        }
      });
      break;
    default:
      return waitsForTheOther(how);
  }

  return openFixture();
};
