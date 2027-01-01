import { copyFile, glob, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { array, is, looseObject, parse, record, string, tuple, unknown } from "valibot";
import { build, createServer } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";

import { root } from "../../built.ts";
import journal from "../../../packages/journal/package.json" with { type: "json" };
import { installedTool, tools } from "../../toolchain.ts";
import { packAll, type Packed, refuseAssets } from "../src/pack.ts";
import { openRegistry, type Registry } from "../src/registry.ts";
import { type Ended, run } from "../src/run.ts";
import { compareSizes, measure, readSizes } from "../src/sizes.ts";
import { readTitle, serveFolder } from "./page.ts";

const why =
  "Take out what no user needs. Change this list only for something that we promise to users";

const oldNode = installedTool(root, tools.oldNode);
const bun = join(installedTool(root, tools.bun), "bin/bun");
let folder = "";
let packed: Array<Packed> = [];
let registry: Registry = { url: "", close: () => {} };

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-packed-"));
  packed = await packAll(join(folder, "tarballs"), "1.2.3");
  registry = await openRegistry(
    [...packed, await packNextCore()],
    [
      { folder: "packages/effect", name: "effect-oldest" },
      { folder: "packages/testing", name: "vite", servedAs: "vite" },
    ],
  );
});

afterAll(async () => {
  registry.close();
  await rm(folder, { recursive: true, force: true });
});

const core = "@sanguine.build/core";
const nextVersion = "0.0.1";

async function packNextCore(): Promise<Packed> {
  const now = packed.find(({ manifest }) => manifest.name === core);

  if (now === undefined) {
    throw new Error("there is no packed core");
  }

  const stage = join(folder, "next-core");
  const tarball = join(folder, "next-core.tgz");
  const manifest = { ...now.manifest, version: nextVersion };
  const code = join(stage, "package/src/version.js");

  await mkdir(stage);
  await run("tar", ["-xzf", now.tarball], stage);
  await writeFile(join(stage, "package/package.json"), JSON.stringify(manifest));
  await writeFile(code, (await readFile(code, "utf8")).replace(now.manifest.version, nextVersion));
  await run("tar", ["-czf", tarball, "package"], stage);

  return { ...now, manifest, tarball };
}

const names = (): Array<string> => packed.map(({ manifest }) => manifest.name);

async function newProject(name: string): Promise<string> {
  const project = join(folder, name);

  await mkdir(project);
  await writeFile(join(project, "package.json"), '{ "private": true, "type": "module" }\n');
  await writeFile(join(project, "empty.npmrc"), "");

  return project;
}

const settings = (project: string): Record<string, string> => ({
  HOME: project,
  npm_config_registry: registry.url,
  npm_config_userconfig: join(project, "empty.npmrc"),
  npm_config_cache: join(project, ".npm"),
  npm_config_update_notifier: "false",
});

function runNpm(project: string, ...args: Array<string>): Promise<Ended> {
  const npm = join(oldNode, "lib/node_modules/npm/bin/npm-cli.js");

  return run(join(oldNode, "bin/node"), [npm, ...args], project, settings(project));
}

const runPnpm = (project: string, ...args: Array<string>): Promise<Ended> =>
  run(
    "pnpm",
    [...args, `--store-dir=${join(project, ".store")}`, `--registry=${registry.url}`],
    project,
    settings(project),
  );

const tarballOf = (name: string): string =>
  packed.find(({ manifest }) => manifest.name === name)?.tarball ?? "";

async function listFiles(name: string): Promise<Array<string>> {
  const { output } = await run("tar", ["-tzf", tarballOf(name)], folder);

  return output
    .trim()
    .split("\n")
    .map((path) => path.replace("package/", ""))
    .toSorted();
}

const entryFields = new Set("exports imports bin main module browser types typings".split(" "));

const entriesIn = (manifest: string) =>
  Object.fromEntries(
    Object.entries(parse(record(string(), unknown()), JSON.parse(manifest))).filter(([field]) =>
      entryFields.has(field),
    ),
  );

const readWorkspaceEntries = async (path: string) =>
  entriesIn(await readFile(join(root, path, "package.json"), "utf8"));

async function readPackedEntries(name: string) {
  const { output } = await run("tar", ["-xzOf", tarballOf(name), "package/package.json"], folder);

  return entriesIn(output);
}

const sourceOf = (entry: string | { default: string }): string =>
  is(string(), entry) ? entry : entry.default.replace(/\.js$/u, ".ts");

const module = (path: string): Array<string> => [`${path}.d.ts`, `${path}.js`];

const lists = [
  {
    name: "@sanguine.build/proto",
    folder: "proto",
    exports: {
      "./protocol": { types: "./ts/protocol.d.ts", default: "./ts/protocol.js" },
      "./quiet": { types: "./ts/quiet.d.ts", default: "./ts/quiet.js" },
      "./v1": { types: "./gen/v1.d.ts", default: "./gen/v1.js" },
      "./v1/json": { types: "./gen/v1.json.d.ts", default: "./gen/v1.json.js" },
      "./v1/open": { types: "./ts/open-v1.d.ts", default: "./ts/open-v1.js" },
      "./v1/pack": { types: "./ts/pack-v1.d.ts", default: "./ts/pack-v1.js" },
      "./v1/parts": { types: "./gen/v1.parts.d.ts", default: "./gen/v1.parts.js" },
      "./v1/schema.json": "./gen/v1.schema.json",
    },
    files: [
      "LICENSE",
      "README.md",
      ...module("gen/v1"),
      ...module("gen/v1.json"),
      ...module("gen/v1.messages"),
      ...module("gen/v1.parts"),
      "gen/v1.schema.json",
      "limits.proto",
      "package.json",
      ...["budget", "inflate", "json", "open-v1", "pack-v1", "protocol", "quiet", "wire"].flatMap(
        (name) => module(`ts/${name}`),
      ),
      "v1/sanguine.proto",
    ],
  },
  {
    name: "@sanguine.build/proto-effect",
    folder: "proto/effect",
    exports: { "./v1": { types: "./gen/v1.d.ts", default: "./gen/v1.js" } },
    files: ["LICENSE", "README.md", ...module("gen/v1"), "package.json", ...module("ts/schema")],
  },
  {
    name: "@sanguine.build/access",
    folder: "packages/access",
    exports: {
      ".": { types: "./src/access.d.ts", default: "./src/access.js" },
      "./inside": { types: "./src/inside.d.ts", default: "./src/inside.js" },
    },
    files: [
      "LICENSE",
      "README.md",
      "package.json",
      ...[
        "access",
        "held",
        "inside",
        "limits",
        "may",
        "pass",
        "printed",
        "question",
        "token",
      ].flatMap((name) => module(`src/${name}`)),
    ],
  },
  {
    name: "@sanguine.build/core",
    folder: "packages/core",
    exports: {
      ".": { types: "./src/core.d.ts", default: "./src/core.js" },
      "./core.wasm": "./core.wasm",
      "./define": { types: "./src/define/define.d.ts", default: "./src/define/define.js" },
      "./inside": { types: "./src/inside.d.ts", default: "./src/inside.js" },
      "./url": { types: "./src/url.d.ts", default: "./src/url.js" },
    },
    files: [
      "LICENSE",
      "README.md",
      "core.wasm",
      ...module("gen/core"),
      "package.json",
      ...module("src/core"),
      ...["canvas", "change", "define", "field", "node", "translate"].flatMap((name) =>
        module(`src/define/${name}`),
      ),
      ...["entries", "format", "inside", "messages", "name"].flatMap((name) =>
        module(`src/${name}`),
      ),
      ...module("src/url"),
      ...module("src/version"),
    ],
  },
  {
    name: "@sanguine.build/effect",
    folder: "packages/effect",
    exports: {
      ".": { types: "./src/effect.d.ts", default: "./src/effect.js" },
      "./browser": { types: "./src/browser.d.ts", default: "./src/browser.js" },
      "./cloudflare": { types: "./src/cloudflare.d.ts", default: "./src/cloudflare.js" },
      "./server": { types: "./src/server.d.ts", default: "./src/server.js" },
    },
    files: [
      "LICENSE",
      "README.md",
      "package.json",
      ...[
        "agent",
        "browser",
        "canvas",
        "cloudflare",
        "define",
        "effect",
        "errors",
        "open",
        "server",
      ].flatMap((name) => module(`src/${name}`)),
      "src/wasm.d.ts",
    ],
  },
];

for (const { name, folder: path, exports, files } of lists) {
  test(`a user of the packed ${name} gets only what is on this list`, async () => {
    expect(await readPackedEntries(name), why).toEqual({ exports });
    expect(await listFiles(name), why).toEqual(files.toSorted());
    expect(await readWorkspaceEntries(path), why).toEqual({
      exports: Object.fromEntries(
        Object.entries(exports).map(([entry, target]) => [entry, sourceOf(target)]),
      ),
    });
  });
}

test("no package holds a source, a test or a setting of ours", async () => {
  const strange = await Promise.all(
    names().map(async (name) =>
      (await listFiles(name))
        .filter((path) => /(?<!\.d)\.ts$|^test\/|tsconfig/u.test(path))
        .map((path) => `${name}/${path}`),
    ),
  );

  expect(strange.flat()).toEqual([]);
});

test("the package of the core gives out no codec of its messages", async () => {
  const core = await import("../../../packages/core/src/core.ts");

  expect(Object.keys(core).toSorted()).toEqual([
    "CoreTrapped",
    "DropReason",
    "Fault",
    "StateCopy",
    "ask",
    "maxBytes",
    "maxItems",
    "openCore",
    "requireSameVersion",
    "savedEditIn",
    "settledIn",
    "withWriters",
  ]);
});

async function startTwice(project: string, program: string, args: Array<string>) {
  await copyFile(join(import.meta.dirname, "app.ts"), join(project, "app.ts"));

  return [await run(program, args, project), await run(program, args, project)];
}

const bothStarts = ["[]", '["card-1"]'].map((before) => ({
  code: 0,
  output: `{"before":${before},"states":["saved"]}\n`,
  problems: "",
}));

async function startServer(project: string, program: string, args: Array<string>) {
  await copyFile(join(import.meta.dirname, "server.ts"), join(project, "server.ts"));

  const { output, ...ended } = await run(program, [...args, "server.ts"], project);

  return { ...ended, output: output.trim().split("\n").slice(-3) };
}

const answersOnlyItsPage = {
  ...{ code: 0, problems: "" },
  output: ["127.0.0.1 404", "[::1] 404", "refused without a page"],
};

test("npm installs all packages in an empty folder, an edit is still there after a new start, and the server starts", async () => {
  const project = await newProject("oldest");
  const node = join(oldNode, "bin/node");

  const installed = await runNpm(project, "install", "--no-audit", "--no-fund", ...names());

  expect(installed).toMatchObject({ code: 0, problems: "" });
  expect(await startTwice(project, node, ["--no-warnings", "app.ts"])).toEqual(bothStarts);
  expect(await startServer(project, node, ["--no-warnings"])).toEqual(answersOnlyItsPage);
});

async function findEffect(project: string): Promise<Array<string>> {
  const modules = join(project, "node_modules");
  const found: Array<string> = [];

  for await (const path of glob("**/{package.json,*.js,*.ts}", { cwd: modules })) {
    const isOurs = path.startsWith("@sanguine.build/") && !path.includes("/node_modules/");

    if (/(?:^|node_modules\/)(?:effect|@effect\/[^/]+)\/package\.json$/u.test(path)) {
      found.push(path);
    } else if (
      isOurs &&
      /["'](?:effect|@effect)["'/]/u.test(await readFile(join(modules, path), "utf8"))
    ) {
      found.push(path);
    }
  }

  return found.toSorted();
}

async function installAndFindEffect(name: string, wanted: Array<string>): Promise<Array<string>> {
  const project = await newProject(name);
  const { code, problems } = await runNpm(project, "install", "--no-audit", "--no-fund", ...wanted);

  expect(code, problems).toBe(0);

  return findEffect(project);
}

test("only an app that asks for our Effect packages gets Effect", async () => {
  const withEffect = ["@sanguine.build/effect", "@sanguine.build/proto-effect"];
  const others = names().filter((name) => !withEffect.includes(name));

  const [none, ...both] = await Promise.all([
    installAndFindEffect("without-effect", others),
    ...withEffect.map(async (name) => ({
      name,
      found: await installAndFindEffect(basename(name), [name]),
    })),
  ]);

  expect(none).toEqual([]);

  for (const { name, found } of both) {
    expect(found).toContain("effect/package.json");
    expect(found).toContain(`${name}/package.json`);
  }
});

test("Bun installs all packages in an empty folder, an edit is still there after a new start, and the server starts", async () => {
  const project = await newProject("bun");

  const installed = await run(bun, ["add", ...names()], project, {
    HOME: project,
    XDG_CONFIG_HOME: project,
    BUN_CONFIG_REGISTRY: registry.url,
    BUN_INSTALL_CACHE_DIR: join(project, ".bun"),
  });

  expect(installed.code, installed.problems).toBe(0);
  expect(await startTwice(project, bun, ["app.ts"])).toEqual(bothStarts);
  expect(await startServer(project, bun, [])).toEqual(answersOnlyItsPage);
});

test.each([
  {
    tool: "npm",
    add: (project: string, ...all: Array<string>) => runNpm(project, "install", ...all),
  },
  {
    tool: "pnpm",
    add: (project: string, ...all: Array<string>) => runPnpm(project, "add", ...all),
  },
])(
  "$tool installs two versions of our packages, the app stops at the start, and the advice repairs it",
  async ({ tool, add }) => {
    const project = await newProject(`mixed-${tool}`);
    const others = names().filter((name) => name !== core);
    const start = () => run(join(oldNode, "bin/node"), ["--no-warnings", "app.ts"], project);

    await copyFile(join(import.meta.dirname, "app.ts"), join(project, "app.ts"));
    expect(await add(project, ...others, `${core}@${nextVersion}`)).toMatchObject({ code: 0 });

    const refused = await start();

    expect(refused).toMatchObject({ code: 1, output: "" });
    expect(refused.problems).toContain(
      `${core} ${nextVersion} opened this canvas, but the client or the room needs 1.2.3. Install the same version of all @sanguine.build packages. If a lock file holds an old one, run "npm install" or "pnpm add" with NAME@VERSION for each.`,
    );
    expect(await add(project, ...names().map((name) => `${name}@1.2.3`))).toMatchObject({
      code: 0,
    });
    expect(await start()).toEqual({
      code: 0,
      output: '{"before":[],"states":["saved"]}\n',
      problems: "",
    });
  },
);

const load = `
const problems = [];
for (const entry of process.argv.slice(1)) {
  try {
    if (entry.endsWith(".wasm")) {
      const { readFile } = await import("node:fs/promises");
      await WebAssembly.compile(await readFile(new URL(import.meta.resolve(entry))));
    } else if (entry.endsWith(".json")) {
      await import(entry, { with: { type: "json" } });
    } else {
      await import(entry);
    }
  } catch (error) {
    problems.push(entry + ": " + error.message.split("\\n")[0].replace(/ imported from .*/, ""));
  }
}
console.log(JSON.stringify(problems));
`;

const asWorker = `
const { readFileSync } = await import("node:fs");
const { registerHooks } = await import("node:module");
registerHooks({
  load: (url, context, next) =>
    url.endsWith(".wasm")
      ? {
          format: "module",
          shortCircuit: true,
          source: \`export default new WebAssembly.Module(Buffer.from("\${readFileSync(new URL(url)).toString("base64")}", "base64"))\`,
        }
      : next(url, context),
});
`;

const onlyInWorkers: ReadonlySet<string> = new Set([
  "@sanguine.build/cloudflare",
  "@sanguine.build/cloudflare/checker",
  "@sanguine.build/effect/cloudflare",
]);

const entriesOf = ({ manifest: { name, exports } }: Packed): Array<string> =>
  Object.keys(exports).map((entry) => `${name}${entry.slice(1)}`);

async function installStrictly(project: string, wanted: Array<string>): Promise<void> {
  const installed = await runPnpm(project, "add", "--config.hoist=false", ...wanted);

  if (installed.code !== 0) {
    throw new Error(`pnpm did not install: ${installed.output}${installed.problems}`);
  }
}

async function loadAlone(each: Packed): Promise<Array<string>> {
  const { name } = each.manifest;
  const project = await newProject(`alone-${basename(name)}`);

  await installStrictly(project, [name, ...Object.keys(each.manifest.peerDependenciesMeta)]);

  const { inWorker = [], inNode = [] } = Object.groupBy(entriesOf(each), (entry) =>
    onlyInWorkers.has(entry) ? "inWorker" : "inNode",
  );

  const loaded = [
    { code: asWorker + load, entries: inWorker },
    { code: load, entries: inNode },
  ].map(async ({ code, entries }) => {
    const { output, problems } = await run(
      process.execPath,
      ["--no-warnings", "--input-type=module", "--eval", code, ...entries],
      project,
    );

    return problems === "" ? parse(array(string()), JSON.parse(output)) : [problems];
  });

  return (await Promise.all(loaded)).flat();
}

test("every entry of a package loads when the project has no other package of ours", async () => {
  const problems = await Promise.all(packed.map(loadAlone));

  expect(problems.flat()).toEqual([]);
});

describe("a page finds core.wasm by itself", () => {
  const client = "@sanguine.build/client";

  const main = `
import { openTab } from "${client}/browser";
const coreUrl = new URLSearchParams(location.search).get("core") ?? undefined;
try {
  const tab = await openTab({ url: "/canvas", id: "one", report: console.error, coreUrl });
  const core = await tab.openCore();
  document.title = "the core opened, and it is a " + typeof core.step;
} catch (error) {
  document.title = error.message;
}
`;

  const opened = "the core opened, and it is a function";
  let project = "";

  beforeAll(async () => {
    project = await newProject("page");

    const installed = await runNpm(project, "install", "--no-audit", "--no-fund", client, core);

    expect(installed).toMatchObject({ code: 0 });
    await writeFile(join(project, "main.js"), main);
    await writeFile(
      join(project, "index.html"),
      '<!doctype html><script type="module" src="/main.js"></script>',
    );
  });

  test("on the dev server of Vite", async () => {
    const server = await createServer({
      ...{ root: project, configFile: false, logLevel: "error" },
      server: { host: "127.0.0.1", port: 0 },
    });

    try {
      await server.listen();

      expect(await readTitle(server.resolvedUrls?.local[0] ?? "")).toBe(opened);
    } finally {
      await server.close();
    }
  });

  test("in a build of Vite, also at another address, and a wrong one is named", async () => {
    await build({
      ...{ root: project, configFile: false, logLevel: "error" },
      build: { target: "esnext" },
    });
    await copyFile(join(project, `node_modules/${core}/core.wasm`), join(project, "dist/my.wasm"));

    const site = await serveFolder(join(project, "dist"));

    try {
      expect(await readTitle(site.url)).toBe(opened);
      expect(await readTitle(`${site.url}?core=/my.wasm`)).toBe(opened);
      expect(await readTitle(`${site.url}?core=/none.wasm`)).toBe(
        "core.wasm did not load from /none.wasm. Give its address as coreUrl.",
      );
    } finally {
      await site.close();
    }
  });

  test("without a bundler", async () => {
    const installed = packed.filter(({ manifest }) =>
      [client, core, "@sanguine.build/proto"].includes(manifest.name),
    );

    const { output } = await run(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        "console.log(JSON.stringify(process.argv.slice(1).map((name) => [name, import.meta.resolve(name)])))",
        ...installed.flatMap(entriesOf),
        "valibot",
      ],
      project,
    );

    const places = parse(array(tuple([string(), string()])), JSON.parse(output));

    const imports = Object.fromEntries(
      places.map(([name, url]) => [name, url.slice(url.indexOf("/node_modules/"))]),
    );

    await writeFile(
      join(project, "plain.html"),
      `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script><script type="module" src="/main.js"></script>`,
    );

    const site = await serveFolder(project);

    try {
      expect(await readTitle(`${site.url}plain.html`)).toBe(opened);
    } finally {
      await site.close();
    }
  });
});

async function loadedBy(at: string, path: string, seen = new Set<string>()): Promise<Set<string>> {
  if (seen.has(path)) {
    return seen;
  }

  seen.add(path);

  const code = await readFile(join(at, path), "utf8");

  for (const [, name = ""] of code.matchAll(/(?:from|import)\s*\(?\s*"(?<name>[^"]+)"/gu)) {
    if (name.startsWith(".")) {
      await loadedBy(at, join(path, "..", name), seen);
    } else {
      seen.add(name);
    }
  }

  return seen;
}

async function findLoaded(name: string, wanted: RegExp): Promise<Record<string, Array<string>>> {
  const project = await newProject(`entries-${basename(name)}`);
  const { exports } = packed.find(({ manifest }) => manifest.name === name)?.manifest ?? {};

  expect(await runNpm(project, "install", "--no-audit", name)).toMatchObject({ code: 0 });

  const loads = await Promise.all(
    Object.entries(exports ?? {}).map(async ([entry, to]) => {
      const loaded = await loadedBy(
        join(project, "node_modules", name),
        join(is(string(), to) ? to : to.default),
      );

      return [entry, [...loaded].filter((each) => wanted.test(each)).toSorted()] as const;
    }),
  );

  return Object.fromEntries(loads.filter(([, found]) => found.length > 0));
}

test("only its own entry loads what only a browser or only a server has", async () => {
  const ofClient = /(?:browser\/|core\/url$|^(?:react|effect)\b)/u;

  expect(await findLoaded("@sanguine.build/client", ofClient)).toEqual({
    "./browser": [
      "@sanguine.build/core/url",
      "src/browser/browser.js",
      "src/browser/budget.js",
      "src/browser/device.js",
      "src/browser/door.js",
      "src/browser/turns.js",
    ],
  });
  expect(await findLoaded("@sanguine.build/effect", /browser|core\/url$|^react\b|server/u)).toEqual(
    {
      "./browser": ["@sanguine.build/client/browser", "src/browser.js"],
      "./server": ["@sanguine.build/server/inside", "src/server.js"],
    },
  );

  const ofServer = await findLoaded("@sanguine.build/server", /^(?:ws|node:http|node:sqlite)$/u);

  expect(ofServer).toEqual({
    ".": ["node:http", "node:sqlite", "ws"],
    "./inside": ["node:http", "node:sqlite", "ws"],
  });
});

const compile = (project: string) => run(join(root, "node_modules/.bin/tsc"), ["-p", "."], project);

const writeConfig = (project: string): Promise<void> =>
  writeFile(
    join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...{ module: "nodenext", target: "es2025", strict: true, noEmit: true },
        ...{ skipLibCheck: false, resolveJsonModule: true, types: ["node"] },
        typeRoots: [join(root, "node_modules/@types")],
      },
      include: ["*.ts"],
    }),
  );

test("the types of every entry fit a strict project, and a wrong use is found", async () => {
  const project = await newProject("types");

  await installStrictly(project, [...names(), "@types/react"]);
  await writeConfig(project);
  await writeFile(
    join(project, "every.ts"),
    packed
      .flatMap(entriesOf)
      .filter((entry) => !/\.(?:json|wasm)$/u.test(entry))
      .map((entry, at) => `export * as entry${at} from "${entry}";\n`)
      .join(""),
  );

  expect(await compile(project)).toEqual({ code: 0, output: "", problems: "" });
  await writeFile(
    join(project, "wrong.ts"),
    'import { maxBytes } from "@sanguine.build/proto/v1";\nexport const wrong: string = maxBytes.entry;\n',
  );
  expect((await compile(project)).output).toContain(
    "wrong.ts(2,14): error TS2322: Type 'number' is not assignable to type 'string'.",
  );
});

test("the packed client README page fits a browser without Node types", async () => {
  const project = await newProject("browser-types-client");

  await installStrictly(project, ["@sanguine.build/client"]);

  const readme = await readFile(
    join(project, "node_modules/@sanguine.build/client/README.md"),
    "utf8",
  );

  const example = readme.split("## A page without React")[1] ?? "";
  const config = example.split("```json\n")[1]?.split("```")[0] ?? "";
  const page = example.split("```ts\n")[1]?.split("```")[0] ?? "";

  expect(JSON.parse(config)).toMatchObject({
    compilerOptions: {
      ...{ strict: true, skipLibCheck: false, noEmit: true },
      ...{ types: [], lib: ["ES2020", "DOM", "ESNext.Disposable"] },
    },
  });
  expect(page).toContain('from "./plan.ts"');
  await writeFile(join(project, "tsconfig.json"), config);
  await writeFile(join(project, "page.ts"), page);
  await writeFile(
    join(project, "plan.ts"),
    'import type { openCanvas } from "@sanguine.build/client/browser";\nexport declare const Plan: Parameters<typeof openCanvas>[0];\n',
  );
  expect(await compile(project)).toEqual({ code: 0, output: "", problems: "" });
});

test("the packed client README parent example fits a browser without Node types", async () => {
  const project = await newProject("browser-types-client-parents");

  await installStrictly(project, ["@sanguine.build/client", "@sanguine.build/core"]);

  const readme = await readFile(
    join(project, "node_modules/@sanguine.build/client/README.md"),
    "utf8",
  );

  const example = readme.split("## Nodes that move together")[1] ?? "";
  const page = example.split("```ts\n")[1]?.split("```")[0] ?? "";

  expect(page).toContain('from "./plan.ts"');
  await writeFile(
    join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...{ strict: true, skipLibCheck: false, noEmit: true },
        ...{ module: "preserve", target: "es2020", lib: ["es2020", "dom", "esnext.disposable"] },
        types: [],
        allowImportingTsExtensions: true,
      },
    }),
  );
  await writeFile(join(project, "page.ts"), page);
  await writeFile(
    join(project, "plan.ts"),
    [
      'import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";',
      'export const Table = defineNode("table", { fields: { name: field.string() }, size: { width: 160, height: 120 } });',
      'export const Guest = defineNode("guest", { fields: { name: field.string() }, size: { width: 90, height: 60 } });',
      'export const Plan = defineCanvas("plan", { nodes: [Table, Guest] });',
    ].join("\n"),
  );
  expect(await compile(project)).toEqual({ code: 0, output: "", problems: "" });
});

test("the packed Effect SDK fits a browser without Node types", async () => {
  const project = await newProject("browser-types-effect");

  await installStrictly(project, ["@sanguine.build/effect", "effect"]);
  await writeFile(
    join(project, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...{ module: "preserve", target: "es2020", lib: ["es2020", "dom"], types: [] },
        ...{ strict: true, skipLibCheck: false, noEmit: true },
      },
    }),
  );
  await writeFile(
    join(project, "page.ts"),
    'export { openCanvas } from "@sanguine.build/effect";\nexport { CanvasClient } from "@sanguine.build/effect/browser";\n',
  );
  expect(await compile(project)).toEqual({ code: 0, output: "", problems: "" });
});

const versionOf = async (name: string): Promise<string> =>
  parse(
    looseObject({ version: string() }),
    JSON.parse(
      await readFile(join(root, "packages/effect/node_modules", name, "package.json"), "utf8"),
    ),
  ).version;

test.each(["effect-oldest", "effect"])(
  "a program with %s compiles with the packed SDK and runs",
  async (name) => {
    const project = await newProject(`sdk-${name}`);
    const version = await versionOf(name);

    await installStrictly(project, ["@sanguine.build/effect", `effect@${version}`]);
    await writeConfig(project);
    await copyFile(join(import.meta.dirname, "plan.ts"), join(project, "plan.ts"));

    expect(await compile(project)).toEqual({ code: 0, output: "", problems: "" });
    expect(await run(process.execPath, ["--no-warnings", "plan.ts"], project)).toEqual({
      code: 0,
      output: `${JSON.stringify({ version, _tag: "CanvasNotOpened", message: "The canvas plan did not open: there is no server" })}\n`,
      problems: "",
    });
  },
);

const nodeTypes = Array.from({ length: 50 }, (_, at) => `N${at}`);

const typesOf = (imports: string, [text, whole, color]: ReadonlyArray<string>): string =>
  [
    imports,
    ...nodeTypes.map(
      (name) =>
        `const ${name} = defineNode("${name}", { fields: { title: ${text}, week${name}: ${whole}, color: ${color} }, defaults: { color: "red" }, label: "title", size: { width: 1, height: 1 } });`,
    ),
    `export const Plan = defineCanvas("plan", { nodes: [${nodeTypes.join(", ")}] });`,
    'export const next = (node: AnyNodeOf<typeof Plan>) => node.type === "N7" ? N7.update(node, { weekN7: node.weekN7 + 1 }) : undefined;',
  ].join("\n");

const fifties = [
  {
    ...{ name: "core", limit: 200_000 },
    code: typesOf(
      'import { defineCanvas, defineNode, field, type AnyNodeOf } from "@sanguine.build/core/define";',
      ["field.string()", "field.whole()", 'field.oneOf("red", "blue")'],
    ),
  },
  {
    ...{ name: "effect", limit: 400_000 },
    code: typesOf(
      'import { defineCanvas, defineNode, type AnyNodeOf } from "@sanguine.build/effect";\nimport { Schema } from "effect";',
      ["Schema.String", "Schema.Int", 'Schema.Literals(["red", "blue"])'],
    ),
  },
];

test.each(fifties)(
  "50 types of node with $name stay cheap to compile",
  async ({ name, limit, code: types }) => {
    const project = await newProject(`fifty-${name}`);

    await installStrictly(project, [
      `@sanguine.build/${name}`,
      ...(name === "effect" ? [`effect@${await versionOf("effect")}`] : []),
    ]);
    await writeFile(join(project, "fifty.ts"), types);

    const { code, output } = await run(
      join(root, "node_modules/.bin/tsc"),
      [
        ...["--strict", "--noEmit", "--module", "nodenext", "--target", "es2025", "--types", ""],
        ...["--singleThreaded", "--extendedDiagnostics", "fifty.ts"],
      ],
      project,
    );

    const work = Number(/^Instantiations:\s+(?<count>\d+)$/mu.exec(output)?.groups?.["count"]);

    expect(code, output).toBe(0);
    expect(work).toBeGreaterThan(0);
    expect(work, "The types of `define` became much more work").toBeLessThan(limit);
  },
);

test("an older Node hears which version the packages need", async () => {
  const project = await newProject("older");

  const refused = await runPnpm(
    project,
    ...["add", "--engine-strict", "--config.node-version=1.0.0", "@sanguine.build/journal"],
  );

  expect(refused.code).not.toBe(0);
  expect(refused.output + refused.problems).toContain(journal.engines.node);
});

test("no package is far from its known size", async () => {
  expect(
    compareSizes(await readSizes(), await measure(packed)),
    "If that is right, run: node tools/pack/src/main.ts --accept-sizes",
  ).toEqual([]);
});

test("a package that is new, gone or much larger is named", () => {
  expect(
    compareSizes({ same: 100, larger: 100, gone: 5 }, { same: 125, larger: 126, added: 7 }),
  ).toEqual([
    "larger had 100 bytes and has 126",
    "gone had 5 bytes and has 0",
    "added had 0 bytes and has 7",
  ]);
});

test("a release has one version, checksums and a license for all that it installs", async () => {
  const release = join(folder, "tarballs");
  const version = "1.2.3";
  const ours = new Set(packed.map(({ manifest }) => manifest.name));

  for (const { manifest } of packed) {
    expect(manifest.version).toBe(version);

    const needed = Object.entries({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
    }).filter(([name]) => ours.has(name));

    for (const [name, range] of needed) {
      expect(range, `${manifest.name} needs ${name}`).toBe(version);
    }
  }

  expect(await run("sha512sum", ["-c", "SHA512SUMS"], release)).toMatchObject({ code: 0 });

  const project = await newProject("licenses");
  const wanted = names().map((name) => `${name}@${version}`);
  const locked = await runNpm(project, "install", "--package-lock-only", ...wanted);
  expect(locked.code, locked.problems).toBe(0);

  const lock = parse(
    looseObject({ packages: record(string(), unknown()) }),
    JSON.parse(await readFile(join(project, "package-lock.json"), "utf8")),
  );

  const installed = Object.keys(lock.packages)
    .map((path) => path.split("node_modules/").at(-1) ?? "")
    .filter((name) => name !== "" && !name.startsWith("@sanguine.build/"));

  expect(JSON.parse(await readFile(join(release, "licenses.json"), "utf8"))).toEqual(
    installed.toSorted().map((name) => ({ name, license: "MIT" })),
  );
});

test("a release refuses a wrong version and a folder with an older one", async () => {
  await expect(packAll(join(folder, "wrong"), "1.2.3-a..b")).rejects.toThrow("not a version");
  await expect(packAll(join(folder, "tarballs"), "1.2.4")).rejects.toThrow("is not empty");
});

test("packing with a version refuses a picture", () => {
  expect(() => refuseAssets("example", ["src/picture.png"])).toThrow("src/picture.png");
});
