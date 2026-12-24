import { createHash } from "node:crypto";
import { globSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { type InferOutput, object, parse, record, string } from "valibot";

import { type Ended, runBlood } from "./blood.ts";
import { CouldNotRun } from "./exit.ts";
import { tools } from "./toolchain.ts";

const root = join(import.meta.dirname, "..");

type Recipe = {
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
      "tools/blood-lint/src/parser.ts",
      "tools/blood-lint/src/tree.ts",
    ],
  },
} satisfies Record<string, Recipe>;

export type Name = keyof typeof recipes;

/** Adds packages that are not ours to the sources, and makes more files from the built one. */
export type Extra = {
  addPackages: (sources: string) => Promise<Array<string>>;
  makeMore: (
    built: Uint8Array<ArrayBuffer>,
    sources: string,
  ) => Promise<Record<string, Uint8Array>>;
};

const Stamp = object({ blood: string(), inputs: string(), files: record(string(), string()) });

type Stamp = InferOutput<typeof Stamp>;

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function readInputs(name: Name): Promise<{ blood: Map<string, Uint8Array>; hash: string }> {
  const { packages, scripts = [] }: Recipe = recipes[name];
  const blood = new Map<string, Uint8Array>();
  const hash = createHash("sha256").update(tools.wasi.version);
  const patterns = packages.map((each) => `${each}/*.blood`);

  for (const path of [
    ...["tools/blood.ts", "tools/built.ts", ...scripts],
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

async function publish(name: Name, files: Record<string, Uint8Array>, stamp: Stamp): Promise<void> {
  const folder = join(root, dirname(recipes[name].output));

  await mkdir(folder, { recursive: true });

  const fresh = await mkdtemp(join(folder, ".new-"));

  try {
    for (const [file, bytes] of [
      ...Object.entries(files),
      [`${name}.stamp`, `${JSON.stringify(stamp)}\n`] as const,
    ]) {
      await writeFile(join(fresh, file), bytes);
      await rename(join(fresh, file), join(folder, file));
    }
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
}

/** Builds from a copy of the inputs in an empty folder, so an edit meanwhile cannot get in. */
export async function build(name: Name, extra?: Extra): Promise<Ended> {
  const { output, entry, options = [] }: Recipe = recipes[name];
  const { blood, hash } = await readInputs(name);
  const main = basename(output);

  return runBlood(
    ["build", entry, "--emit=cdylib", "--target=wasm32-unknown-unknown", ...options, "-o", main],
    {
      prepare: async (sources) => {
        const members = new Set((await extra?.addPackages(sources)) ?? []);

        for (const [path, bytes] of blood) {
          const member = basename(dirname(path));

          members.add(member);
          await mkdir(join(sources, member), { recursive: true });
          await writeFile(join(sources, member, basename(path)), bytes);
        }

        await writeFile(
          join(sources, "workspace.blood"),
          `Workspace { members: ${JSON.stringify([...members])} }\n`,
        );
      },
      finish: async (sources) => {
        const built = await readFile(join(sources, main)).catch((error: unknown) => {
          throw new CouldNotRun(`Blood ended well, but it wrote no ${main}`, { cause: error });
        });

        const all = { [main]: built, ...(await extra?.makeMore(built, sources)) };

        await publish(name, all, {
          blood: tools.blood.version,
          inputs: hash,
          files: Object.fromEntries(
            Object.entries(all).map(([file, bytes]) => [file, digest(bytes)]),
          ),
        });
      },
    },
  );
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
