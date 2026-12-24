import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { CouldNotRun } from "../../../tools/exit.ts";

const root = join(import.meta.dirname, "../../..");
const notSource = new Set(["dist", ".blood", "node_modules"]);

export type Planted = { core: string; remove: () => Promise<void> };

function must(command: string, args: Array<string>, cwd: string): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: "utf8" });

  if (status !== 0) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${stdout}${stderr}`);
  }

  return stdout;
}

/**
 * Runs the shipped files with a patch, without changing them. A patched TypeScript file takes the
 * place of the shipped one when Node loads it. A patched core is built in a copy.
 */
export async function plant(patches: ReadonlyArray<string>): Promise<Planted> {
  const core = process.env["SANGUINE_CORE"] ?? join(root, "blood/dist/core.wasm");

  if (patches.length === 0) {
    return { core, remove: async () => {} };
  }

  const copy = await mkdtemp(join(tmpdir(), "sanguine-planted-"));
  const files = patches.map((patch) => resolve(patch));

  const touched = new Set(
    files.flatMap((file) =>
      must("git", ["apply", "--numstat", file], copy)
        .split("\n")
        .flatMap((line) => line.split("\t")[2] ?? []),
    ),
  );

  const isCore = [...touched].some((path) => path.startsWith("blood/"));

  if (isCore) {
    await cp(join(root, "blood"), join(copy, "blood"), {
      recursive: true,
      filter: (source) => !notSource.has(basename(source)),
    });
  }

  const sources = new Map<string, string>();

  for (const path of touched) {
    await mkdir(dirname(join(copy, path)), { recursive: true });
    await cp(join(root, path), join(copy, path));
  }

  for (const file of files) {
    must("git", ["apply", file], copy);
  }

  for (const path of touched) {
    const source = await readFile(join(copy, path), "utf8");

    if (source === (await readFile(join(root, path), "utf8"))) {
      throw new CouldNotRun(`the patches do not change ${path}`);
    }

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
    must(
      process.execPath,
      [
        ...[join(root, "tools/pinned.ts"), "blood", "build", "wasm.open"],
        ...["--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "core.wasm"],
      ],
      join(copy, "blood"),
    );
  }

  return {
    core: isCore ? join(copy, "blood/core.wasm") : core,
    remove: () => rm(copy, { recursive: true, force: true }),
  };
}
