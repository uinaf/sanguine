import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, test } from "vite-plus/test";
import { followShipped, type Shipped } from "./shipped.ts";

const TOOL = "@sanguine.build/schema-tool";
const READER = "tools/schema/strict/v1.ts";
const PATH = `../../../${READER}`;
const USE = `import { findUnknown } from "${TOOL}/strict/v1";`;
const A = "packages/a/package.json";
const INDEX = "packages/a/src/index.ts";
const HELPERS = "packages/a/test/helpers.ts";

type Files = Readonly<Record<string, string>>;

const manifestOf = (name: string, more: object = {}): string =>
  JSON.stringify({ name, exports: { ".": "./src/index.ts" }, ...more });

const workspace: Files = {
  "package.json": manifestOf("workspace", { devDependencies: { [TOOL]: "workspace:*" } }),
  "tools/schema/package.json": manifestOf(TOOL),
  [READER]: "export const findUnknown = 1;",
  "blood/package.json": JSON.stringify({ name: "@sanguine.build/blood" }),
  "model/package.json": manifestOf("@sanguine.build/model", { dependencies: { [TOOL]: "*" } }),
  "model/src/index.ts": USE,
  "packages/b/package.json": manifestOf("b"),
  "packages/b/src/index.ts": 'import { readFile } from "node:fs/promises";',
  [A]: manifestOf("a", {
    dependencies: { b: "workspace:*", valibot: "catalog:" },
    devDependencies: { [TOOL]: "workspace:*" },
  }),
  [INDEX]:
    'import "b"; import "valibot"; import data from "./data.json"; export * from "./more.mts";',
  "packages/a/src/data.json": "{}",
  "packages/a/src/more.mts": 'import type { A } from "a"; // from tools/schema',
  "packages/a/src/a.test.ts": USE,
  [HELPERS]: `export { findUnknown } from "${PATH}";`,
};

const follow = async (
  files: Files,
  ...links: ReadonlyArray<readonly [from: string, to: string]>
): Promise<Shipped> => {
  const root = await mkdtemp(join(tmpdir(), "confined-"));

  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }

    for (const [from, to] of links) {
      await symlink(relative(dirname(from), to), join(root, from));
    }

    return followShipped(root);
  } finally {
    await rm(root, { recursive: true });
  }
};

test("no shipped package reaches the strict reader or a tool", () => {
  const { reached, onPage, problems } = followShipped(resolve(import.meta.dirname, "../../.."));

  assert.deepEqual(problems, []);
  assert.ok(reached.has("proto/gen/v1.ts") && reached.has("proto/ts/wire.ts"));
  assert.ok(onPage.has("packages/client/src/client.ts") && onPage.has("packages/core/src/core.ts"));
});

test("a workspace that uses the reader only in tests is fine", async () => {
  const { reached, problems } = await follow(workspace);

  assert.deepEqual(problems, []);
  assert.deepEqual([...reached].toSorted(), [
    "packages/a/src/data.json",
    INDEX,
    "packages/a/src/more.mts",
    "packages/b/src/index.ts",
  ]);
});

test("the website is private and a shipped entry cannot import it", async () => {
  const site = {
    ...workspace,
    "apps/www/package.json": JSON.stringify({ name: "website", private: true }),
    "apps/www/src/art.ts": "export const heart = [];",
  };

  assert.deepEqual((await follow(site)).problems, []);

  const { problems } = await follow({
    ...site,
    [INDEX]: 'export * from "../../../apps/www/src/art.ts";',
  });

  assert.deepEqual(problems, [`${A} > ${INDEX} > apps/www/src/art.ts: never ships`]);
});

const NEVER = `${A} > ${INDEX} > ${READER}: never ships`;
const HIDDEN = `${A} > ${INDEX}: cannot be followed,`;

const OTHER = "packages/b/src/index.ts";
const OUTSIDE = "is a file of another package";
const CORE_FILE = "@sanguine.build/core/core.wasm";
const FINDS_CORE = `import.meta.resolve("${CORE_FILE}");`;

const sources: ReadonlyArray<readonly [source: string, problem: string]> = [
  [USE, `${A} > ${INDEX}: imports ${TOOL}/strict/v1, which never ships`],
  [
    'export { findUnknown } from "../test/helpers.ts";',
    `${A} > ${INDEX} > ${HELPERS} > ${READER}: never ships`,
  ],
  [`export * from "${PATH}";`, NEVER],
  [`export * as reader from "${PATH}";`, NEVER],
  [`import type { Root } from "${PATH}";`, NEVER],
  [`type Root = import("${PATH}").Root;`, NEVER],
  [`import reader = require("${PATH}");`, NEVER],
  [`const late = await import("${PATH}");`, NEVER],
  [`const late = await import(\`${PATH}\`);`, NEVER],
  [`const reader = require("${PATH}");`, NEVER],
  [`await import("${PATH}" + "");`, `${HIDDEN} it has an import that is computed`],
  ["await import(`./${name}.ts`);", `${HIDDEN} it has an import that is computed`],
  ["require(name);", `${HIDDEN} it has an import that is computed`],
  ["const load = require;", `${HIDDEN} it has a use of require that is no call`],
  [`new URL("${PATH}", import.meta.url);`, `${HIDDEN} it has import.meta`],
  ['import.meta.resolve("valibot");', `${HIDDEN} it has import.meta`],
  [`import.meta.resolve("${CORE_FILE}" + "");`, `${HIDDEN} it has import.meta`],
  [`import.meta.resolve(\`${CORE_FILE}\`);`, `${HIDDEN} it has import.meta`],
  [
    'new URL("../core.wasm", import.meta.url);',
    `${A} > ${INDEX} > packages/a/core.wasm: is not there`,
  ],
  ['new URL("../core.wasm" + "", import.meta.url);', `${HIDDEN} it has import.meta`],
  [FINDS_CORE, `${HIDDEN} ${CORE_FILE} is no dependency of its package`],
  ['import { createRequire } from "node:module";', `${HIDDEN} node:module loads code by name`],
  ['import { fork } from "child_process";', `${HIDDEN} child_process loads code by name`],
  ['import "#reader";', `${HIDDEN} #reader is no dependency of its package`],
  ['import "vitest";', `${HIDDEN} vitest is no dependency of its package`],
  ["import {", `${HIDDEN} it has a syntax error`],
  [`/// <reference path="${PATH}" />`, `${HIDDEN} it has a reference in a comment`],
  ['export * from "../../b/src/index.ts";', `${A} > ${INDEX} > ${OTHER}: ${OUTSIDE}`],
  ['import "./more";', `${A} > ${INDEX} > packages/a/src/more: is not there`],
];

for (const [source, problem] of sources) {
  test(`refused in a shipped file: ${source}`, async () => {
    assert.deepEqual((await follow({ ...workspace, [INDEX]: source })).problems, [problem]);
  });
}

const packages: ReadonlyArray<readonly [what: string, files: Files, problem: string]> = [
  [
    "a .cts file that requires the reader",
    {
      [A]: manifestOf("a", { exports: "./src/index.cts" }),
      "packages/a/src/index.cts": `require("${PATH}");`,
    },
    `${A} > packages/a/src/index.cts > ${READER}: never ships`,
  ],
  [
    "one condition of many exports",
    {
      [A]: manifestOf("a", {
        exports: { ".": "./src/data.json", "./x": { node: [{ import: `../../${READER}` }] } },
      }),
    },
    `${A} > ${READER}: never ships`,
  ],
  [
    "a bin",
    { [A]: manifestOf("a", { exports: {}, bin: { a: "test/helpers.ts" } }) },
    `${A} > ${HELPERS} > ${READER}: never ships`,
  ],
  [
    "a main",
    { [A]: manifestOf("a", { exports: "./src/data.json", main: "test/helpers.ts" }) },
    `${A} > ${HELPERS} > ${READER}: never ships`,
  ],
  [
    "other exports for the published package",
    {
      [A]: manifestOf("a", {
        exports: "./src/data.json",
        publishConfig: { exports: "./test/helpers.ts" },
      }),
    },
    `${A} > ${HELPERS} > ${READER}: never ships`,
  ],
  [
    "an export of another package's file",
    { [A]: manifestOf("a", { exports: { ".": "./src/data.json", "./b": "../b/src/index.ts" } }) },
    `${A} > ${OTHER}: ${OUTSIDE}`,
  ],
  [
    "the built core in a package that is not the core",
    {
      [A]: manifestOf("a", { exports: "../../blood/dist/core.wasm" }),
      "blood/dist/core.wasm": "",
    },
    `${A} > blood/dist/core.wasm: ${OUTSIDE}`,
  ],
  [
    "a pattern in exports",
    { [A]: manifestOf("a", { exports: { "./*": "./test/*.ts" } }) },
    `${A} > packages/a/test/*.ts: is not there`,
  ],
  [
    "an entry that is no module",
    {
      [A]: manifestOf("a", { exports: "./index.html" }),
      "packages/a/index.html": `<script src="${PATH}">`,
    },
    `${A} > packages/a/index.html: cannot be followed, it is no module`,
  ],
  ["no entry point", { [A]: JSON.stringify({ name: "a" }) }, `${A}: names no exports and no bin`],
  ["empty exports", { [A]: manifestOf("a", { exports: {} }) }, `${A}: names no exports and no bin`],
  [
    "a script at install",
    { [A]: manifestOf("a", { exports: "./src/data.json", scripts: { postinstall: "node x" } }) },
    `${A}: cannot be followed, it runs postinstall`,
  ],
  ...["dependencies", "peerDependencies", "optionalDependencies"].map(
    (kind) =>
      [
        `the tool in ${kind}`,
        { [A]: manifestOf("a", { exports: "./src/data.json", [kind]: { [TOOL]: "workspace:*" } }) },
        `${A}: depends on ${TOOL} at workspace:*, which never ships`,
      ] as const,
  ),
  ...["link:../../tools/schema", `workspace:${TOOL}@*`].map(
    (version) =>
      [
        `the tool under another name at ${version}`,
        { [A]: manifestOf("a", { exports: "./src/data.json", dependencies: { reader: version } }) },
        `${A}: depends on reader at ${version}, which never ships`,
      ] as const,
  ),
  [
    "a package in a new folder",
    { "sdk/x/package.json": manifestOf("x", { exports: "./x.ts" }), "sdk/x/x.ts": USE },
    `sdk/x/package.json > sdk/x/x.ts: imports ${TOOL}/strict/v1, which never ships`,
  ],
  [
    "Blood with an entry point",
    {
      "blood/package.json": manifestOf("@sanguine.build/blood", { exports: "./x.ts" }),
      "blood/x.ts": `import "../${READER}";`,
    },
    `blood/package.json > blood/x.ts > ${READER}: never ships`,
  ],
];

for (const [what, files, problem] of packages) {
  test(`refused in a shipped package: ${what}`, async () => {
    assert.deepEqual((await follow({ ...workspace, ...files })).problems, [problem]);
  });
}

const client = "packages/client";
const needsCore = { dependencies: { "@sanguine.build/core": "workspace:*" } };

const withServer: Files = {
  ...workspace,
  "packages/core/package.json": manifestOf("@sanguine.build/core"),
  "packages/core/src/index.ts": "",
  "packages/server/package.json": manifestOf("@sanguine.build/server", needsCore),
  "packages/server/src/index.ts": 'import "./local.ts";',
  "packages/server/src/local.ts": FINDS_CORE,
  [`${client}/package.json`]: manifestOf("@sanguine.build/client", needsCore),
  [`${client}/src/index.ts`]: 'import "@sanguine.build/core"; import "./more.ts";',
  [`${client}/src/more.ts`]: "",
};

test("a file that only a server loads may find the core", async () => {
  assert.deepEqual((await follow(withServer)).problems, []);
});

test("a file that a page loads may not find the core, also in another package", async () => {
  const why = "names core.wasm, and a page loads it";
  const page = `@sanguine.build/client > ${client}/src/index.ts`;
  const own = { ...withServer, [`${client}/src/more.ts`]: FINDS_CORE };
  const inCore = { ...withServer, "packages/core/src/index.ts": FINDS_CORE };

  assert.deepEqual((await follow(own)).problems, [`${page} > ${client}/src/more.ts: ${why}`]);
  assert.deepEqual((await follow(inCore)).problems, [
    `${page} > packages/core/src/index.ts: ${why}`,
  ]);
});

test("a page may load the file of the core that names the one beside it", async () => {
  const core = "packages/core/core.wasm";
  const built = "blood/dist/core.wasm";

  const files = {
    ...withServer,
    [built]: "",
    "packages/core/src/index.ts": 'export const url = new URL("../core.wasm", import.meta.url);',
  };

  const { reached, problems } = await follow(files, [core, built]);

  assert.deepEqual(problems, []);
  assert.ok(reached.has(built));
});

test("only one file, which starts the app of a user, may start a program", async () => {
  const spawns = 'import "node:child_process";';
  const name = "@sanguine.build/testing";
  const manifest = { "packages/testing/package.json": manifestOf(name) };
  const index = "packages/testing/src/index.ts";
  const process = "packages/testing/src/process.ts";

  const good = { ...workspace, ...manifest, [index]: 'import "./process.ts";', [process]: spawns };

  assert.deepEqual((await follow(good)).problems, []);
  assert.deepEqual((await follow({ ...good, [index]: spawns })).problems, [
    `packages/testing/package.json > ${index}: cannot be followed, node:child_process loads code by name`,
  ]);
});

test("only the checker may start a thread, and the file of that thread is followed", async () => {
  const at = "packages/checker";
  const name = "@sanguine.build/checker";
  const thread = `${at}/src/thread.ts`;
  const worker = `${at}/src/worker.ts`;
  const threads = 'import "node:worker_threads";';
  const starts = `${threads} import.meta.resolve("${name}/worker");`;
  const exports = { ".": "./src/thread.ts", "./worker": "./src/worker.ts" };

  const good = {
    ...workspace,
    [`${at}/package.json`]: manifestOf(name, { exports }),
    ...{ [thread]: starts, [worker]: threads },
  };

  const { reached, problems } = await follow(good);

  assert.deepEqual(problems, []);
  assert.ok(reached.has(worker));
  assert.deepEqual((await follow({ ...good, [worker]: `import "../../../${READER}";` })).problems, [
    `${at}/package.json > ${worker} > ${READER}: never ships`,
  ]);
  assert.deepEqual((await follow({ ...workspace, [INDEX]: starts })).problems, [
    `${HIDDEN} node:worker_threads loads code by name`,
    `${HIDDEN} ${name}/worker is no dependency of its package`,
  ]);
});

describe("the core links to its built file", () => {
  const link = "packages/core/core.wasm";
  const built = "blood/dist/core.wasm";
  const core = manifestOf("@sanguine.build/core", { exports: { "./core.wasm": "./core.wasm" } });
  const files = { ...workspace, "packages/core/package.json": core, "blood/dist/other.wasm": "" };

  test("before it is built", async () => {
    const { reached, problems } = await follow(files, [link, built]);

    assert.deepEqual(problems, []);
    assert.ok(reached.has(built));
  });

  test("after it is built", async () => {
    const { reached, problems } = await follow({ ...files, [built]: "" }, [link, built]);

    assert.deepEqual(problems, []);
    assert.ok(reached.has(built));
  });

  test("but to no other file there", async () => {
    assert.deepEqual((await follow(files, [link, "blood/dist/other.wasm"])).problems, [
      `packages/core/package.json > ${link}: is a file of another package`,
    ]);
  });

  test("and not through a linked folder that hides where the link ends", async () => {
    const hidden = {
      ...files,
      "packages/core/package.json": manifestOf("@sanguine.build/core", {
        exports: { "./core.wasm": "./sub/core.wasm" },
      }),
      "x/y/z/deep/other.txt": "",
      "x/blood/dist/other.txt": "",
    };

    const { problems } = await follow(
      hidden,
      ["packages/core/sub", "x/y/z/deep"],
      ["x/y/z/deep/core.wasm", "x/blood/dist/core.wasm"],
      ["x/blood/dist/core.wasm", READER],
    );

    assert.deepEqual(problems, [
      "packages/core/package.json > packages/core/sub/core.wasm: never ships",
    ]);
  });

  test("and the built file is no link to something that never ships", async () => {
    assert.deepEqual((await follow(files, [link, built], [built, READER])).problems, [
      `packages/core/package.json > ${link}: never ships`,
    ]);
  });
});

test("no other package may link to the built core", async () => {
  const files = {
    ...workspace,
    [A]: manifestOf("a", { exports: "./core.wasm" }),
    "blood/dist/core.wasm": "",
  };

  assert.deepEqual(
    (await follow(files, ["packages/a/core.wasm", "blood/dist/core.wasm"])).problems,
    [`${A} > packages/a/core.wasm: ${OUTSIDE}`],
  );
});

test("a link to the reader is refused", async () => {
  const files = { ...workspace, [INDEX]: 'export * from "./link.ts";' };

  assert.deepEqual((await follow(files, ["packages/a/src/link.ts", READER])).problems, [
    `${A} > ${INDEX} > packages/a/src/link.ts: never ships`,
  ]);
});
