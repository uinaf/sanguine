import { createHash } from "node:crypto";
import { constants, lstatSync } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
} from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { CouldNotRun } from "../../tools/exit.ts";
import { cacheFolder } from "../../tools/toolchain.ts";
import type { Copy } from "./check.ts";
import { run } from "./run.ts";

const limitMs = 180_000;

const outsideGit = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

const bloodLibrary =
  /\/toolchain\/blood-[^/]+\/std-store\/(?:[^/]+\/)*(?:backing|intern|memo)\.pack$/u;

export type Base = {
  folder: string;
  tree: string;
  shared: Array<string>;
  stamp: Map<string, string>;
  browsers: string;
};

export async function must(command: string, args: Array<string>, cwd: string): Promise<string> {
  const { ok, output } = await run(command, args, { cwd, limitMs, env: outsideGit() });

  if (!ok) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${output}`);
  }

  return output;
}

async function copy(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });
}

export async function stampOf(folders: Array<string>): Promise<Map<string, string>> {
  const stamp = new Map<string, string>();

  for (const folder of folders) {
    for (const path of ["", ...(await readdir(folder, { recursive: true }))]) {
      const file = join(folder, path);
      const { mode, size, mtimeNs, ctimeNs, ino } = await lstat(file, { bigint: true });

      const changed = bloodLibrary.test(file)
        ? createHash("sha256")
            .update(await readFile(file))
            .digest("hex")
        : ctimeNs;

      stamp.set(file, [mode, size, mtimeNs, changed, ino].join(" "));
    }
  }

  return stamp;
}

/** Without the stamps, because they change with the sources even when the built file is the same. */
export async function fingerprint(folder: string): Promise<string> {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const hash = createHash("sha256");

  for (const file of files
    .filter((each) => each.isFile() && !each.name.endsWith(".stamp"))
    .map((each) => join(each.parentPath, each.name))
    .toSorted()) {
    hash.update(`${relative(folder, file)}\0`).update(await readFile(file));
  }

  return hash.digest("hex");
}

/** The website reads HEAD at build time. Test the files on disk, including uncommitted changes. */
export async function copySources(source: string, tree: string): Promise<void> {
  const listed = await must(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    source,
  );

  await must(
    "git",
    ["clone", "--quiet", "--no-checkout", "--no-local", "--no-tags", "--depth=1", source, tree],
    source,
  );
  await must("git", ["remote", "remove", "origin"], tree);
  await must("git", ["read-tree", "HEAD"], tree);
  await Promise.all(
    listed
      .split("\0")
      .filter(
        (path) =>
          path !== "" && lstatSync(join(source, path), { throwIfNoEntry: false }) !== undefined,
      )
      .map((path) => copy(join(source, path), join(tree, path))),
  );
}

export async function makeBase(source: string, folder: string): Promise<Base> {
  const [tree, shared] = [join(folder, "tree"), join(folder, "shared")];

  await copySources(source, tree);
  await copy(join(cacheFolder(source), "toolchain"), join(shared, "toolchain"));
  await mkdir(cacheFolder(tree), { recursive: true });
  await symlink(join(shared, "toolchain"), join(cacheFolder(tree), "toolchain"));

  await must(
    "pnpm",
    ["install", "--offline", "--frozen-lockfile", "--package-import-method=clone-or-copy"],
    tree,
  );
  await mkdir(join(shared, "node_modules"));
  await rename(join(tree, "node_modules/.pnpm"), join(shared, "node_modules/.pnpm"));
  await symlink(join(shared, "node_modules/.pnpm"), join(tree, "node_modules/.pnpm"));

  const browser = await must(
    process.execPath,
    ["--print", 'require("playwright").chromium.executablePath()'],
    tree,
  );

  const [browsers = "", revision = ""] = browser.split(/\/chromium-(?<revision>\d+)\//u);

  const used = (await readdir(browsers).catch(() => []))
    .filter((name) => name.endsWith(`-${revision}`))
    .map((name) => join(browsers, name));

  await must("chmod", ["-R", "a-w", shared], folder);

  const all = [shared, ...used];

  return { folder, tree, shared: all, stamp: await stampOf(all), browsers };
}

export async function requireUntouched({ shared, stamp }: Base): Promise<void> {
  const now = await stampOf(shared);
  const paths = [...new Set([...stamp.keys(), ...now.keys()])];
  const changed = paths.find((path) => stamp.get(path) !== now.get(path));

  if (changed !== undefined) {
    throw new CouldNotRun(
      `a check changed ${changed}, which all copies share, so no result counts: ${stamp.get(changed) ?? "nothing"} became ${now.get(changed) ?? "nothing"}`,
    );
  }
}

export async function withCopy<Value>(
  { folder, tree, browsers }: Base,
  work: (copied: Copy) => Promise<Value>,
): Promise<Value> {
  const mine = await mkdtemp(join(folder, "copy-"));
  const [root, home, temporary] = ["tree", "home", "tmp"].map((name) => join(mine, name));

  if (root === undefined || home === undefined || temporary === undefined) {
    throw new Error("a copy needs three folders");
  }

  try {
    await Promise.all([copy(tree, root), mkdir(home), mkdir(temporary)]);

    return await work({
      root,
      env: {
        ...Object.fromEntries(
          Object.entries(outsideGit()).filter(([name]) => !name.startsWith("SANGUINE_")),
        ),
        HOME: home,
        TMPDIR: temporary,
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_DATA_HOME: join(home, ".local/share"),
        XDG_STATE_HOME: join(home, ".local/state"),
        PLAYWRIGHT_BROWSERS_PATH: browsers,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        LC_ALL: "C",
      },
    });
  } finally {
    await rm(mine, { recursive: true, force: true });
  }
}
