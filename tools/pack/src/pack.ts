import { globSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import {
  boolean,
  type InferOutput,
  looseObject,
  object,
  optional,
  parse,
  record,
  string,
} from "valibot";

import { readBuilt, root } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";
import { run } from "./run.ts";

const supportedNode = "^24.15.0 || >=25.8.0";

const Manifest = looseObject({
  name: string(),
  version: string(),
  exports: record(string(), string()),
  dependencies: optional(record(string(), string()), {}),
  peerDependencies: optional(record(string(), string()), {}),
  peerDependenciesMeta: optional(record(string(), object({ optional: boolean() })), {}),
});

type Manifest = InferOutput<typeof Manifest>;

type Entry = string | { types: string; default: string };

type Described = Pick<
  Manifest,
  "name" | "version" | "dependencies" | "peerDependencies" | "peerDependenciesMeta"
> & {
  license: string;
  type: "module";
  repository: { type: "git"; url: string; directory: string };
  engines: { node: string };
  exports: Record<string, Entry>;
};

export type Packed = {
  /** Where the sources are, from the root of the repository. */
  folder: string;
  manifest: Described;
  tarball: string;
};

const isSource = (path: string): boolean => /(?<!\.d)\.ts$/u.test(path);

async function must(file: string, args: Array<string>, cwd: string): Promise<void> {
  const { code, output, problems } = await run(file, args, cwd);

  if (code !== 0) {
    throw new CouldNotRun(`${basename(file)} ${args.join(" ")} failed: ${output}${problems}`);
  }
}

export const findPackages = (): Array<string> =>
  globSync(["proto/package.json", "proto/effect/package.json", "packages/*/package.json"], {
    cwd: root,
  })
    .map((path) => dirname(path))
    .toSorted();

async function compile(folder: string, sources: Array<string>, stage: string): Promise<void> {
  const config = join(stage, "tsconfig.json");

  await writeFile(
    config,
    JSON.stringify({
      extends: join(root, "tsconfig.json"),
      compilerOptions: {
        noEmit: false,
        declaration: true,
        rewriteRelativeImportExtensions: true,
        rootDir: join(root, folder),
        outDir: join(stage, "package"),
        typeRoots: [join(root, "node_modules/@types")],
      },
      include: [],
      files: sources.map((path) => join(root, folder, path)),
    }),
  );
  await must(join(root, "node_modules/.bin/tsc"), ["-p", config], stage);
}

function entryOf(path: string): Entry {
  const name = path.replace(/\.ts$/u, "");

  return isSource(path) ? { types: `${name}.d.ts`, default: `${name}.js` } : path;
}

function describe(folder: string, manifest: Manifest): Described {
  const { name, version, dependencies, peerDependencies, peerDependenciesMeta, exports } = manifest;

  return {
    ...{ name, version, license: "MIT", type: "module" },
    repository: {
      type: "git",
      url: "git+https://github.com/uinaf/sanguine.git",
      directory: folder,
    },
    engines: { node: supportedNode },
    exports: Object.fromEntries(
      Object.entries(exports).map(([entry, path]) => [entry, entryOf(path)]),
    ),
    dependencies,
    peerDependencies,
    peerDependenciesMeta,
  };
}

async function packOne(folder: string, to: string): Promise<Packed> {
  const stage = await mkdtemp(join(tmpdir(), "sanguine-pack-"));
  const shipped = join(stage, "package");

  try {
    await must("pnpm", ["pack", "--out", join(stage, "sources.tgz")], join(root, folder));
    await must("tar", ["-xzf", "sources.tgz"], stage);

    const all = globSync("**/*.ts", { cwd: shipped });
    const sources = all.filter(isSource);

    const manifest = parse(
      Manifest,
      JSON.parse(await readFile(join(shipped, "package.json"), "utf8")),
    );

    await compile(folder, all, stage);
    await Promise.all(sources.map((path) => rm(join(shipped, path))));

    for (const path of Object.values(manifest.exports).filter((each) => each.endsWith(".wasm"))) {
      await writeFile(join(shipped, path), await readBuilt("core", basename(path)));
    }

    const described = describe(folder, manifest);
    const tarball = join(to, `${basename(manifest.name)}-${manifest.version}.tgz`);

    await writeFile(join(shipped, "package.json"), `${JSON.stringify(described, null, 2)}\n`);
    await must("pnpm", ["pack", "--out", tarball], shipped);

    return { folder, manifest: described, tarball };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/** Makes one file for each package, as npm would give it to a user. It publishes nothing. */
export async function packAll(to: string): Promise<Array<Packed>> {
  await mkdir(to, { recursive: true });

  return Promise.all(findPackages().map((folder) => packOne(folder, to)));
}
