import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { toolFolder, tools } from "../toolchain.ts";

const source = join(import.meta.dirname, "../..");
const leftOut = new Set([".blood", ".cache"]);
const nextBlood = "0.0.0-next";
let root = "";

const copied = [
  ...["blood", "packages/core", "proto", "tools"],
  ...[".gitignore", ".node-version", "package.json", "tsconfig.json", "vite.config.ts"],
];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-built-"));
  await Promise.all(
    copied.map((path) =>
      cp(join(source, path), join(root, path), {
        recursive: true,
        verbatimSymlinks: true,
        filter: (from) => !leftOut.has(basename(from)),
      }),
    ),
  );
  await symlink(join(source, "node_modules"), join(root, "node_modules"));
});

afterEach(() => rm(root, { recursive: true, force: true }));

type Ended = { code: number; output: string };

function start(program: string, args: Array<string>, cwd = root): Promise<Ended> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(?:SANGUINE_|GUARD_|VITEST|NODE_ENV$|GITHUB_)/u.test(name),
    ),
  );

  return new Promise((resolve) => {
    const child = execFile(program, args, { cwd, env }, (_, out, problems) => {
      resolve({ code: child.exitCode ?? -1, output: stripVTControlCharacters(out + problems) });
    });
  });
}

const change = async (path: string, from: string, to: string): Promise<void> => {
  const text = await readFile(join(root, path), "utf8");

  expect(text).toContain(from);
  await writeFile(join(root, path), text.replace(from, to));
};

const onlyThese = [
  "the size of a text is its number of bytes",
  "Blood refuses a length that lies before it allocates",
];

async function runSingleTests(): Promise<Array<string>> {
  const { output } = await start(join(root, "node_modules/.bin/vp"), [
    ...["test", "run", "--testNamePattern", onlyThese.join("|")],
    ...["packages/core/test/sizes.test.ts", "tools/schema/test/blood.test.ts"],
  ]);

  const passed = /^ +Tests +(?<passed>\d+ passed)/mu.exec(output)?.groups?.["passed"];
  const refusals = output.match(/(?<=^CouldNotRun: blood\/dist\/).*(?=\. Run: )/gmu) ?? [];

  return [...new Set(refusals), passed ?? "no test ran"]
    .map((line) => line.replace(tools.blood.version, "OLD").replace(nextBlood, "NEW"))
    .toSorted();
}

test("single tests run on the files that this checkout built", async () => {
  expect(await runSingleTests()).toEqual(["2 passed"]);
});

test("a single test right after a new compiler refuses the files of the old one", async () => {
  await change("tools/toolchain.ts", `"${tools.blood.version}"`, `"${nextBlood}"`);

  expect(await runSingleTests()).toEqual([
    "core.wasm comes from Blood OLD, but this checkout uses NEW",
    "no test ran",
    "schemacheck.wasm comes from Blood OLD, but this checkout uses NEW",
  ]);
});

test("a single test right after an edit in Blood refuses the files from before it", async () => {
  await change("blood/core/core.blood", "namespace ", "// edited\nnamespace ");

  expect(await runSingleTests()).toEqual([
    "core.wasm comes from other sources than this checkout has",
    "no test ran",
    "schemacheck.wasm comes from other sources than this checkout has",
  ]);
});

async function load(): Promise<string> {
  const script = `import { readBuilt } from ${JSON.stringify(join(root, "tools/built.ts"))};
await readBuilt("core.wasm").then(() => console.log("loaded"), (error) => console.log(error.message));`;

  const { output } = await start(process.execPath, ["--input-type=module", "--eval", script]);

  return output.trim();
}

const core = "blood/dist/core.wasm";
const otherSources = `${core} comes from other sources than this checkout has. Run: pnpm run prelab`;

test.each([
  {
    what: "another compiler",
    edit: () => change("tools/toolchain.ts", `"${tools.blood.version}"`, `"${nextBlood}"`),
    says: `${core} comes from Blood ${tools.blood.version}, but this checkout uses ${nextBlood}. Run: pnpm run prelab`,
  },
  {
    what: "a new source",
    edit: () => writeFile(join(root, "blood/core/new.blood"), "namespace sanguine\n"),
    says: otherSources,
  },
  {
    what: "a source that is gone",
    edit: () => rm(join(root, "blood/core/view.blood")),
    says: otherSources,
  },
  {
    what: "another option of the build",
    edit: () => change("blood/vite.config.ts", "--emit cdylib", "--opt=z --emit cdylib"),
    says: otherSources,
  },
  {
    what: "a file that something else wrote",
    edit: () => cp(join(root, "blood/dist/schemacheck.wasm"), join(root, core)),
    says: `${core} is not the file that the last build wrote. Run: pnpm run prelab`,
  },
  {
    what: "a file from before there were stamps",
    edit: () => rm(join(root, `${core}.stamp`)),
    says: `${core}.stamp is not built. Run: pnpm run prelab`,
  },
  {
    what: "no file",
    edit: () => rm(join(root, core)),
    says: `${core} is not built. Run: pnpm run prelab`,
  },
])("refuses $what", async ({ edit, says }) => {
  expect(await load()).toBe("loaded");
  await edit();
  expect(await load()).toBe(says);
});

async function buildWith(compiler: string): Promise<Ended> {
  const folder = toolFolder(root, tools.blood);
  const file = join(folder, "blood");

  await mkdir(folder, { recursive: true });
  await writeFile(file, `#!/bin/sh\n${compiler}\n`, { mode: 0o755 });

  return start(
    process.execPath,
    [join(root, "tools/build.ts"), "wasm.open", "-o", "dist/core.wasm"],
    join(root, "blood"),
  );
}

test("a build makes the file loadable again, and a failed one does not", async () => {
  await change("blood/core/core.blood", "namespace ", "// edited\nnamespace ");
  expect(await load()).toBe(otherSources);
  expect((await buildWith("exit 1")).code).toBe(1);
  expect(await load()).toBe(`${core}.stamp is not built. Run: pnpm run prelab`);
  expect((await buildWith("printf new > dist/core.wasm")).code).toBe(0);
  expect(await load()).toBe("loaded");
});

test("an edit during a build is not taken for built", async () => {
  const built = await buildWith("printf new > dist/core.wasm; echo '// late' >> core/core.blood");

  expect(built.code).toBe(0);
  expect(await load()).toBe(otherSources);
});
