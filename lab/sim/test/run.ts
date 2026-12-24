import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { openModule } from "../src/module.ts";

const root = join(import.meta.dirname, "../../..");

export const plants = join(import.meta.dirname, "plants");
export const breaks = join(root, "lab/guard/breaks");

export const module = await openModule();

type Ended = { code: number | null; output: string };

/** The command of the simulator, as a person runs it in a folder. */
export function simIn(folder: string, ...args: ReadonlyArray<string>): Ended {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../main.ts"), ...args],
    { cwd: folder, encoding: "utf8" },
  );

  return { code: status, output: stdout + stderr };
}

export const sim = (...args: ReadonlyArray<string>): Ended => simIn(root, ...args);
