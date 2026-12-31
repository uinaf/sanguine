import { createHash } from "node:crypto";
import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { type InferOutput, object, parse, record, string } from "valibot";

import { CouldNotRun } from "./exit.ts";
import { tools } from "./toolchain.ts";

export const root = join(import.meta.dirname, "..");

export type Recipe = {
  output: string;
  entry: string;
  options?: Array<string>;
  packages: Array<string>;
  scripts?: Array<string>;
};

/**
 * One way to build each file that we load. A build sees only the Blood files of its `packages`.
 * `scripts` are the other files that change the result.
 */
export const recipes = {
  core: {
    output: "blood/dist/core.wasm",
    entry: "wasm.open",
    options: ["--opt=s"],
    packages: ["blood/core", "blood/schema", "blood/wasm"],
  },
  codec: {
    output: "blood/dist/schemacheck.wasm",
    entry: "schemacheck.root",
    packages: ["blood/schema", "blood/schema-check"],
  },
  sample: {
    output: "lab/guard/sample/dist/sample.wasm",
    entry: "sample.add",
    packages: ["lab/guard/sample"],
  },
  parser: {
    output: "tools/blood-lint/dist/parser.wasm",
    entry: "sanguine_parser.parse_source",
    options: ["--opt=z"],
    packages: ["tools/blood-lint/parser"],
    scripts: [
      "tools/blood-lint/parser/build.ts",
      "tools/blood-source.ts",
      "tools/blood-lint/src/parser.ts",
      "tools/blood-lint/src/tree.ts",
    ],
  },
} satisfies Record<string, Recipe>;

export type Name = keyof typeof recipes;

const Stamp = object({ blood: string(), inputs: string(), files: record(string(), string()) });

export type Stamp = InferOutput<typeof Stamp>;

export const digest = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

type Inputs = { blood: Map<string, Uint8Array>; hash: string };

export async function readInputs(name: Name): Promise<Inputs> {
  const recipe: Recipe = recipes[name];
  const { packages, scripts = [] } = recipe;
  const blood = new Map<string, Uint8Array>();
  const hash = createHash("sha256").update(JSON.stringify([tools.wasi.version, recipe]));
  const patterns = packages.map((each) => `${each}/*.blood`);

  for (const path of [
    ...["tools/blood.ts", "tools/build.ts", ...scripts],
    ...globSync(patterns, { cwd: root }).toSorted(),
  ]) {
    const bytes = await readFile(join(root, path));

    hash.update(`\0${path}\0${digest(bytes)}`);

    if (path.endsWith(".blood")) {
      blood.set(path, bytes);
    }
  }

  return { blood, hash: hash.digest("hex") };
}

/** Reads a built file for a test, and refuses one that this checkout would not build. */
export async function readBuilt(
  name: Name,
  file = basename(recipes[name].output),
): Promise<Buffer<ArrayBuffer>> {
  const folder = dirname(recipes[name].output);

  const refuse = (why: string, cause?: unknown): never => {
    throw new CouldNotRun(`${folder}/${file} ${why}. Run: node tools/build.ts ${name}`, { cause });
  };

  const [bytes, text] = await Promise.all([
    readFile(join(root, folder, file)),
    readFile(join(root, folder, `${name}.stamp`), "utf8"),
  ]).catch((error: unknown) => refuse("or its stamp is missing", error));

  const stamp = parse(Stamp, JSON.parse(text));

  if (stamp.blood !== tools.blood.version) {
    refuse(`comes from Blood ${stamp.blood}, but this checkout uses ${tools.blood.version}`);
  }

  if (stamp.inputs !== (await readInputs(name)).hash) {
    refuse("comes from other sources than this checkout has");
  }

  if (stamp.files[file] !== digest(bytes)) {
    refuse("is not the file that its stamp names");
  }

  return bytes;
}
