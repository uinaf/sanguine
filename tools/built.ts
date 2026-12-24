import { createHash } from "node:crypto";
import { globSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { type InferOutput, object, parse, string } from "valibot";

import { CouldNotRun } from "./exit.ts";
import { tools } from "./toolchain.ts";

const root = join(import.meta.dirname, "..");
const repair = "Run: pnpm run prelab";
const written = new Set([".blood", "dist", "node_modules"]);

const Sources = object({ blood: string(), sources: string() });
const Stamp = object({ ...Sources.entries, file: string() });

export type Sources = InferOutput<typeof Sources>;

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const stampOf = (file: string): string => `${file}.stamp`;

/** The compiler and every file that a build reads. It must name no file that the build task does not. */
export async function readSources(): Promise<Sources> {
  const blood = globSync("**/*.blood", {
    cwd: join(root, "blood"),
    exclude: (path) => written.has(basename(path)),
  });

  const files = [
    ...blood.map((name) => `blood/${name}`),
    "blood/vite.config.ts",
    "tools/pinned.ts",
  ];

  const hash = createHash("sha256");

  for (const name of files.toSorted()) {
    hash.update(`${name}\0${digest(await readFile(join(root, name)))}\n`);
  }

  return { blood: tools.blood.version, sources: hash.digest("hex") };
}

/** Without its stamp a file is refused, so a build that stops halfway leaves nothing to load. */
export async function removeStamp(file: string): Promise<void> {
  await rm(stampOf(file), { force: true });
}

/** `sources` must come from before the build, or an edit during it would look built. */
export async function writeStamp(file: string, sources: Sources): Promise<void> {
  const stamp = { ...sources, file: digest(await readFile(file)) };

  await writeFile(stampOf(file), `${JSON.stringify(stamp)}\n`);
}

function readOrRefuse(file: string, name: string): Promise<Buffer<ArrayBuffer>> {
  return readFile(file).catch((error: unknown) => {
    throw new CouldNotRun(`${name} is not built. ${repair}`, { cause: error });
  });
}

/** Reads a file from `blood/dist` for a test, and refuses one that this checkout would not build. */
export async function readBuilt(
  name: "core.wasm" | "schemacheck.wasm",
): Promise<Buffer<ArrayBuffer>> {
  const path = `blood/dist/${name}`;
  const file = join(root, path);
  const bytes = await readOrRefuse(file, path);
  const text = await readOrRefuse(stampOf(file), `${path}.stamp`);
  const stamp = parse(Stamp, JSON.parse(text.toString()));
  const now = await readSources();

  if (stamp.blood !== now.blood) {
    throw new CouldNotRun(
      `${path} comes from Blood ${stamp.blood}, but this checkout uses ${now.blood}. ${repair}`,
    );
  }

  if (stamp.sources !== now.sources) {
    throw new CouldNotRun(`${path} comes from other sources than this checkout has. ${repair}`);
  }

  if (stamp.file !== digest(bytes)) {
    throw new CouldNotRun(`${path} is not the file that the last build wrote. ${repair}`);
  }

  return bytes;
}
