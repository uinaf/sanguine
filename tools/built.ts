import { createHash } from "node:crypto";
import { globSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { type InferOutput, object, parse, string } from "valibot";

import { CouldNotRun } from "./exit.ts";
import { tools } from "./toolchain.ts";

const root = join(import.meta.dirname, "..");
const written = new Set([".blood", "dist", "node_modules"]);

const homes = [
  { folder: "blood", config: "blood/vite.config.ts", repair: "pnpm run prelab" },
  {
    folder: "lab/guard/sample",
    config: "lab/guard/vite.config.ts",
    repair: "pnpm exec vp run @sanguine.build/guard#build",
  },
];

const Sources = object({ blood: string(), sources: string() });
const Stamp = object({ ...Sources.entries, file: string() });

export type Sources = InferOutput<typeof Sources>;

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const stampOf = (file: string): string => `${file}.stamp`;

function homeOf(file: string): (typeof homes)[number] {
  const home = homes.find(({ folder }) => dirname(file) === join(root, folder, "dist"));

  if (home === undefined) {
    throw new CouldNotRun(`no build task writes ${file}`);
  }

  return home;
}

/** The compilers and every file that a build reads. The input of the build task must hold them all. */
export async function readSources(file: string): Promise<Sources> {
  const { folder, config } = homeOf(file);

  const blood = globSync("**/*.blood", {
    cwd: join(root, folder),
    exclude: (path) => written.has(basename(path)),
  });

  const files = [
    ...blood.map((name) => `${folder}/${name}`),
    ...[config, "tools/blood.ts", "tools/build.ts"],
  ];

  const hash = createHash("sha256").update(`${tools.wasi.version}\n`);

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

/** Reads a built file for a test, and refuses one that this checkout would not build. */
export async function readBuilt(
  path:
    | "blood/dist/core.wasm"
    | "blood/dist/schemacheck.wasm"
    | "lab/guard/sample/dist/sample.wasm",
): Promise<Buffer<ArrayBuffer>> {
  const file = join(root, path);
  const { repair } = homeOf(file);

  const refuse = (why: string, cause?: unknown): never => {
    throw new CouldNotRun(`${path} ${why}. Run: ${repair}`, { cause });
  };

  const [bytes, text] = await Promise.all([readFile(file), readFile(stampOf(file), "utf8")]).catch(
    (error: unknown) => refuse("or its stamp is missing", error),
  );

  const stamp = parse(Stamp, JSON.parse(text));
  const now = await readSources(file);

  if (stamp.blood !== now.blood) {
    refuse(`comes from Blood ${stamp.blood}, but this checkout uses ${now.blood}`);
  }

  if (stamp.sources !== now.sources) {
    refuse("comes from other sources than this checkout has");
  }

  if (stamp.file !== digest(bytes)) {
    refuse("is not the file that the last build wrote");
  }

  return bytes;
}
