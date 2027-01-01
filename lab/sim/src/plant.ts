import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { recipes } from "../../../tools/built.ts";
import { CouldNotRun } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { type Change, notPlain, placeAll, readPatch } from "../../guard/place.ts";

const root = join(import.meta.dirname, "../../..");
const notSource = new Set(["dist", ".blood", "node_modules"]);

/** `core` is the file of a patched core. */
export type Planted = { core?: string; remove: () => Promise<void> };

function must(command: string, args: Array<string>, cwd: string): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8" });

  if (status !== 0) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${stdout}${stderr}`);
  }

  return stdout;
}

async function readChanges(patch: string): Promise<Array<Change>> {
  const text = await readFile(resolve(patch), "utf8").catch((cause: unknown) => {
    throw new CouldNotRun(`there is no patch at ${patch}`, { cause });
  });

  const changes = readPatch(text);

  if (changes === undefined) {
    throw new CouldNotRun(`${patch} does not fit: ${notPlain}`);
  }

  return changes;
}

/**
 * Runs the shipped files with a patch, without changing them. A patched TypeScript file takes the
 * place of the shipped one when Node loads it. A patched core is built in a copy.
 */
export async function plant(patches: ReadonlyArray<string>): Promise<Planted> {
  if (patches.length === 0) {
    return { remove: async () => {} };
  }

  const changes = (await Promise.all(patches.map(readChanges))).flat();
  const placed = await placeAll(root, changes);

  if (placed.tag === "refused") {
    throw new CouldNotRun(`the patch does not fit: ${placed.why}`);
  }

  const touched = [...placed.sources.keys()];

  for (const [path, source] of placed.sources) {
    if (source === (await readFile(join(root, path), "utf8"))) {
      throw new CouldNotRun(`the patches do not change ${path}`);
    }
  }

  const copy = await mkdtemp(join(tmpdir(), "sanguine-planted-"));
  const isCore = touched.some((path) => path.startsWith("blood/"));

  if (isCore) {
    for (const path of ["blood", "tools", "package.json", "packages/journal/package.json"]) {
      await cp(join(root, path), join(copy, path), {
        recursive: true,
        filter: (source) => !notSource.has(basename(source)),
      });
    }

    await mkdir(cacheFolder(copy));

    for (const path of ["node_modules", relative(root, join(cacheFolder(root), "toolchain"))]) {
      await symlink(join(root, path), join(copy, path));
    }
  }

  const sources = new Map<string, string>();

  for (const [path, source] of placed.sources) {
    await mkdir(dirname(join(copy, path)), { recursive: true });
    await writeFile(join(copy, path), source);
    sources.set(pathToFileURL(join(root, path)).href, source);
  }

  registerHooks({
    load: (url, context, next) => {
      const source = sources.get(url);

      return source === undefined
        ? next(url, context)
        : { format: "module-typescript", source, shortCircuit: true };
    },
  });

  if (isCore) {
    must(process.execPath, [join(copy, "tools/build.ts"), "core"], copy);
  }

  return {
    ...(isCore && { core: join(copy, recipes.core.output) }),
    remove: () => rm(copy, { recursive: true, force: true }),
  };
}
