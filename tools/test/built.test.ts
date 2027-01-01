import { execFile } from "node:child_process";
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { toolFolder, tools } from "../toolchain.ts";

const source = join(import.meta.dirname, "../..");
const leftOut = new Set([".blood", ".cache", ".vite-temp"]);
const nextBlood = "0.0.0-next";
let root = "";

const copied = [
  ...["blood", "packages/core", "packages/journal/package.json", "proto", "tools"],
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
  await change("blood/workspace.blood", `"${tools.blood.version}"`, `"${nextBlood}"`);

  expect(await runSingleTests()).toEqual([
    "core.wasm comes from Blood OLD, but this checkout uses NEW",
    "no test ran",
    "schemacheck.wasm comes from Blood OLD, but this checkout uses NEW",
  ]);
});

test("a single test right after an edit in Blood refuses the files from before it", async () => {
  await appendFile(join(root, "blood/schema/wire.blood"), "// edited\n");

  expect(await runSingleTests()).toEqual([
    "core.wasm comes from other sources than this checkout has",
    "no test ran",
    "schemacheck.wasm comes from other sources than this checkout has",
  ]);
});

async function load(name = "core", file?: string): Promise<string> {
  const script = `import { readBuilt } from ${JSON.stringify(join(root, "tools/built.ts"))};
await readBuilt(...${JSON.stringify([name, file].filter(Boolean))}).then(() => console.log("loaded"), (error) => console.log(error.message));`;

  const { output } = await start(process.execPath, ["--input-type=module", "--eval", script]);

  return output.trim();
}

const core = "blood/dist/core.wasm";
const missing = `${core} or its stamp is missing. Run: node tools/build.ts core`;
const otherSources = `${core} comes from other sources than this checkout has. Run: node tools/build.ts core`;
const otherBytes = `${core} is not the file that its stamp names. Run: node tools/build.ts core`;

test.each([
  {
    what: "another compiler",
    edit: () => change("blood/workspace.blood", `"${tools.blood.version}"`, `"${nextBlood}"`),
    says: `${core} comes from Blood ${tools.blood.version}, but this checkout uses ${nextBlood}. Run: node tools/build.ts core`,
  },
  {
    what: "a new source",
    edit: () => writeFile(join(root, "blood/core/new.blood"), "namespace core\n"),
    says: otherSources,
  },
  {
    what: "a source that is gone",
    edit: () => rm(join(root, "blood/core/view.blood")),
    says: otherSources,
  },
  {
    what: "another recipe",
    edit: () => change("tools/built.ts", 'options: ["--opt=s"]', 'options: ["--opt=3"]'),
    says: otherSources,
  },
  {
    what: "a file that something else wrote",
    edit: () => cp(join(root, "blood/dist/schemacheck.wasm"), join(root, core)),
    says: otherBytes,
  },
  {
    what: "a file without a stamp",
    edit: () => rm(join(root, "blood/dist/core.stamp")),
    says: missing,
  },
  { what: "no file", edit: () => rm(join(root, core)), says: missing },
])("refuses $what", async ({ edit, says }) => {
  expect(await load()).toBe("loaded");
  await edit();
  expect(await load()).toBe(says);
});

test.each(["parser.wasm", "std.blood"])("refuses another %s for the lint", async (file) => {
  expect(await load("parser", file)).toBe("loaded");
  await appendFile(join(root, "tools/blood-lint/dist", file), "\n");
  expect(await load("parser", file)).toBe(
    `tools/blood-lint/dist/${file} is not the file that its stamp names. Run: node tools/build.ts parser`,
  );
});

test("an edit makes only the files old that are built from it", async () => {
  await appendFile(join(root, "blood/core/core.blood"), "// edited\n");
  expect([await load("core"), await load("codec")]).toEqual([otherSources, "loaded"]);
  await appendFile(join(root, "blood/schema/wire.blood"), "// edited\n");
  expect(await load("codec")).toContain("comes from other sources");
});

async function buildWith(compiler: string, args = ["core"]): Promise<Ended> {
  const folder = toolFolder(root, tools.blood);

  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "blood"), `#!/bin/sh\n${compiler}\n`, { mode: 0o755 });

  return start(process.execPath, [join(root, "tools/build.ts"), ...args]);
}

const compiles = "cat core/core.blood > core.wasm";
const builtText = () => readFile(join(root, core), "utf8");

test("a build makes the file loadable again, and a failed or an empty one does not", async () => {
  await appendFile(join(root, "blood/core/core.blood"), "// edited\n");
  expect((await buildWith("exit 1")).code).toBe(1);
  expect(await load()).toBe(otherSources);

  const { code, output } = await buildWith("exit 0");

  expect(await load()).toBe(otherSources);
  expect(output).toContain("could not run: Blood ended well, but it wrote no core.wasm");
  expect(code).toBe(2);
  expect((await buildWith(compiles)).code).toBe(0);
  expect(await load()).toBe("loaded");
  expect(await builtText()).toContain("// edited");
});

test("a build takes no option", async () => {
  for (const args of [["core", "--help"], ["core", "-o", "x"], ["--help"], []]) {
    const { code, output } = await buildWith(compiles, args);

    expect(output).toContain("could not run: use: node tools/build.ts NAME");
    expect(code).toBe(2);
  }
});

test("neither an edit nor another build gets into a build that runs", async () => {
  const source = join(root, "blood/core/core.blood");

  const { code } = await buildWith(`cp ${source} kept
echo "// late" >> ${source}
echo other > ${join(root, core)}
${compiles}
cp kept ${source}`);

  expect(code).toBe(0);
  expect(await load()).toBe("loaded");
  expect(await builtText()).toBe(await readFile(source, "utf8"));
});

test("an edit during a build is not taken for built", async () => {
  await buildWith(`${compiles}; echo "// late" >> ${join(root, "blood/core/core.blood")}`);
  expect(await load()).toBe(otherSources);
});
