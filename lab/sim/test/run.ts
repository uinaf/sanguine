import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");

export const plants = join(import.meta.dirname, "plants");
export const breaks = join(import.meta.dirname, "../breaks");
export const guardBreaks = join(root, "lab/guard/breaks");

export const module = await WebAssembly.compile(
  await readFile(process.env["SANGUINE_CORE"] ?? join(root, "blood/dist/core.wasm")),
);

/** The command of the simulator, as a person runs it. */
export function sim(...args: ReadonlyArray<string>): { code: number | null; output: string } {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../main.ts"), ...args],
    { cwd: root, encoding: "utf8" },
  );

  return { code: status, output: stdout + stderr };
}
