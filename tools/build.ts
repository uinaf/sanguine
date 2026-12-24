import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { type Ended, endLike, runBlood } from "./blood.ts";
import { compilerPackages } from "./blood-lint/parser/build.ts";
import { digest, type Name, readInputs, type Recipe, recipes, root, type Stamp } from "./built.ts";
import { CouldNotRun, runMain } from "./exit.ts";
import { tools } from "./toolchain.ts";

/** Adds packages that are not ours to the sources, and makes more files from the built one. */
export type Extra = {
  addPackages: (sources: string) => Promise<Array<string>>;
  makeMore: (
    built: Uint8Array<ArrayBuffer>,
    sources: string,
  ) => Promise<Record<string, Uint8Array>>;
};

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

async function build(name: Name, extra?: Extra): Promise<Ended> {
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

const isName = (name: string): name is Name => Object.hasOwn(recipes, name);

await runMain(async () => {
  const [name = "", ...others] = process.argv.slice(2);

  if (!isName(name) || others.length > 0) {
    throw new CouldNotRun(
      `use: node tools/build.ts NAME, with one of ${Object.keys(recipes).join(", ")}`,
    );
  }

  return endLike(await build(name, name === "parser" ? compilerPackages : undefined));
});
