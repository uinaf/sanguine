import { globSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
import journal from "../../../packages/journal/package.json" with { type: "json" };
import { writeRelease } from "./release.ts";
import { run } from "./run.ts";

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

const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const assetPattern = /\.(?:woff2?|ttf|otf|eot|png|jpe?g|gif|webp|svg|ico|avif|bmp|tiff?)$/iu;

export const refuseAssets = (name: string, files: Array<string>): void => {
  const asset = files.find((path) => assetPattern.test(path));

  if (asset !== undefined) {
    throw new CouldNotRun(`${name} has a font or picture: ${asset}`);
  }
};

const versioned = (dependencies: Record<string, string>, release?: string) =>
  Object.fromEntries(
    Object.entries(dependencies).map(([name, range]) => [
      name,
      release && name.startsWith("@sanguine.build/") ? release : range,
    ]),
  );

function describe(folder: string, manifest: Manifest, release?: string): Described {
  const { name, version, dependencies, peerDependencies, peerDependenciesMeta, exports } = manifest;

  return {
    ...{ name, version: release ?? version, license: "MIT", type: "module" },
    repository: {
      type: "git",
      url: "git+https://github.com/uinaf/sanguine.git",
      directory: folder,
    },
    engines: { node: journal.engines.node },
    exports: Object.fromEntries(
      Object.entries(exports).map(([entry, path]) => [entry, entryOf(path)]),
    ),
    dependencies: versioned(dependencies, release),
    peerDependencies: versioned(peerDependencies, release),
    peerDependenciesMeta,
  };
}

async function packOne(folder: string, to: string, release?: string): Promise<Packed> {
  const stage = await mkdtemp(join(tmpdir(), "sanguine-pack-"));
  const shipped = join(stage, "package");

  try {
    await must("pnpm", ["pack", "--out", join(stage, "sources.tgz")], join(root, folder));
    await must("tar", ["-xzf", "sources.tgz"], stage);

    const files = globSync("**/*", { cwd: shipped });
    const all = files.filter((path) => path.endsWith(".ts"));
    const sources = all.filter(isSource);

    const manifest = parse(
      Manifest,
      JSON.parse(await readFile(join(shipped, "package.json"), "utf8")),
    );

    if (release !== undefined) {
      refuseAssets(manifest.name, files);
    }

    await compile(folder, all, stage);

    if (release !== undefined && manifest.name === "@sanguine.build/core") {
      for (const path of ["src/version.js", "src/version.d.ts"]) {
        const code = await readFile(join(shipped, path), "utf8");
        await writeFile(join(shipped, path), code.replace(`"${manifest.version}"`, `"${release}"`));
      }
    }

    await Promise.all(sources.map((path) => rm(join(shipped, path))));

    for (const path of Object.values(manifest.exports).filter((each) => each.endsWith(".wasm"))) {
      await writeFile(join(shipped, path), await readBuilt("core", basename(path)));
    }

    const described = describe(folder, manifest, release);
    const tarball = join(to, `${basename(manifest.name)}-${described.version}.tgz`);

    await writeFile(join(shipped, "package.json"), `${JSON.stringify(described, null, 2)}\n`);
    await must("pnpm", ["pack", "--out", tarball], shipped);

    return { folder, manifest: described, tarball };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/** Makes one file for each package, as npm would give it to a user. It publishes nothing. */
export async function packAll(to: string, release?: string): Promise<Array<Packed>> {
  if (release !== undefined && !versionPattern.test(release)) {
    throw new CouldNotRun(`the version "${release}" is not a version like 1.2.3`);
  }

  await mkdir(to, { recursive: true });

  if (release !== undefined && (await readdir(to)).length > 0) {
    throw new CouldNotRun(`${to} is not empty, and a release needs a folder of its own`);
  }

  const packed = await Promise.all(findPackages().map((folder) => packOne(folder, to, release)));

  if (release !== undefined) {
    await writeRelease(to, packed);
  }

  return packed;
}
