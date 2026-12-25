import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { CouldNotRun } from "../../tools/exit.ts";

const run = promisify(execFile);

/** A slow disk, and a folder that gets each file as its last finished sync left it. */
export type SlowDisk = { slowerMs: number; disk: string };

export type SyncCounter = { env: Record<string, string>; read: () => number };

/** Counts the disk syncs of a program that starts with `env`. */
export async function countSyncs(folder: string, slow?: SlowDisk): Promise<SyncCounter> {
  const library = join(folder, "syncs.so");
  const file = join(folder, "syncs");

  try {
    await run("cc", [
      ...["-shared", "-fPIC", "-O1", "-Wall", "-Werror", "-o", library],
      join(import.meta.dirname, "syncs.c"),
      ...(process.platform === "darwin" ? [] : ["-ldl"]),
    ]);
  } catch (error) {
    throw new CouldNotRun(
      "counting disk syncs needs a C compiler named cc. Install gcc or clang",
      { cause: error },
    );
  }

  writeFileSync(file, new Uint8Array(8));

  return {
    env: {
      BENCH_SYNCS: file,
      ...(slow === undefined
        ? {}
        : { BENCH_SYNC_MS: String(slow.slowerMs), BENCH_DISK: slow.disk }),
      ...(process.platform === "darwin"
        ? { DYLD_INSERT_LIBRARIES: library }
        : { LD_PRELOAD: library }),
    },
    read: () => Number(readFileSync(file).readBigUInt64LE()),
  };
}
