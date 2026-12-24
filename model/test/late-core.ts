import { existsSync } from "node:fs";
import { join } from "node:path";
import { threadId } from "node:worker_threads";

import type { Core } from "../src/core.ts";
import { firstInputOf } from "./first-input.ts";
import { openCore as openFixture } from "./fixture-core.ts";

let isPlanned = false;

const later = (act: () => void): void => {
  if (!isPlanned) {
    isPlanned = true;
    queueMicrotask(act);
  }
};

const throwLate = (): void => {
  throw new Error("too late to be seen");
};

const pause = (): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
};

let hasSeedOne: boolean | undefined;

const waitsForTheOther = (file: string, isGood: boolean): Core => {
  const core = openFixture();

  return {
    step: (input) => {
      hasSeedOne ??= Buffer.compare(input, firstInputOf(1)) === 0;

      if (!hasSeedOne) {
        later(throwLate);

        return core.step(input);
      }

      while (!existsSync(file)) {
        pause();
      }

      return isGood ? core.step(input) : new Uint8Array();
    },
  };
};

let seed: number | undefined;

const waitsForItsTurn = (folder: string): Core => {
  const core = openFixture();

  return {
    step: (input) => {
      seed ??= [1, 2, 3].find((one) => Buffer.compare(input, firstInputOf(one)) === 0);

      while (!existsSync(join(folder, String(seed)))) {
        pause();
      }

      if (seed === 2) {
        process.exit(17);
      }

      return seed === 3 ? new Uint8Array() : core.step(input);
    },
  };
};

export const openCore = (wrong = ""): Core => {
  if (threadId === 0) {
    throw new Error("this core must not run in the main thread");
  }

  const [how = "", file = ""] = wrong.split(" until ");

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
    case "differs, then throws":
      later(throwLate);

      return { step: () => new Uint8Array() };
    case "takes turns":
      return waitsForItsTurn(file);
    case "is good":
    case "differs":
      return waitsForTheOther(file, how === "is good");
    default:
      throw new Error(`there is no mistake ${how}`);
  }

  return openFixture();
};
