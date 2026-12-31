import { glob, readFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative } from "node:path";

import { expect, test } from "vite-plus/test";

import { root } from "../../built.ts";
import { importsIn } from "../src/imports.ts";

const own = "@sanguine.build/";

const forApps = new Set([
  "client/editor",
  "client/drawing",
  "react/editor",
  ...["core/define", "core/core.wasm", "client/agent", "client/browser", "client/canvas", "react"],
  ...["effect", "effect/browser", "effect/server", "effect/cloudflare", "access", "room/review"],
  ...[
    "server",
    "cloudflare",
    "cloudflare/checker",
    "journal/postgres",
    "journal/sqlite",
    "journal/storage",
  ],
]);

const scripts = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const apps: Array<string> = ["tools/pack/test/editor-app"];

for await (const file of glob("examples/*/package.json", { cwd: root })) {
  apps.push(dirname(file));
}

const namedIn = (file: string, source: string): Array<string> => {
  const isPackage = basename(file) === "package.json";
  const text = isPackage ? source.replaceAll(/"@sanguine\.build\/[\w-]+"\s*:/gu, "") : source;

  return [
    ...(text.match(/@sanguine\.build\/[\w./-]+/gu) ?? []),
    ...(text.match(/(?:[\w.@-]+\/)*\.\.\/[^\s"'`()<>]*/gu) ?? []),
    ...(text.match(
      /(?:(?<=file:\/\/)|(?<![\w:/.]))\/(?!\/)[^\s"'`()<>]*\/packages\/[^\s"'`()<>]*/gu,
    ) ?? []),
  ];
};

function problemOf(app: string, file: string, from: string | null): Array<string> {
  if (from === null) {
    return [`${file} imports something that nobody can read before it runs`];
  }

  if (from.startsWith(own)) {
    const [entry = ""] = from.slice(own.length).split("?", 1);

    return forApps.has(entry) ? [] : [`${file} names ${from}, which is not for apps`];
  }

  const isPath = /^\.{1,2}\/|\/\.\.\//u.test(from);

  const isOutside = /^\/(?!\/)/u.test(from)
    ? from.includes("/packages/")
    : isPath && relative(app, join(dirname(file), from)).startsWith("..");

  return isOutside ? [`${file} names ${from}, which a copy of ${app} does not have`] : [];
}

const problemsIn = (app: string, file: string, source: string): Array<string> => {
  const imports = scripts.has(extname(file)) ? importsIn(file, source) : [];

  return [
    ...new Set(
      [...imports, ...namedIn(file, source)].flatMap((from) => problemOf(app, file, from)),
    ),
  ];
};

test("the homepage editor uses only application entries, including its local imports", async () => {
  const app = "apps/www/src";
  const files = new Set([`${app}/canvas.ts`]);
  const problems: Array<string> = [];

  for (const file of files) {
    const source = await readFile(join(root, file), "utf8");
    problems.push(...problemsIn(app, file, source));

    for (const from of importsIn(file, source)) {
      if (
        from?.startsWith(".") &&
        scripts.has(extname(from)) &&
        !problemOf(app, file, from).length
      ) {
        files.add(join(dirname(file), from));
      }
    }
  }

  expect(problems).toEqual([]);
});

test("the demo, board, starter, review, page editor and planning board are among the apps", () => {
  expect(apps).toEqual(
    expect.arrayContaining([
      "examples/main-demo",
      "examples/board",
      "examples/starter",
      "examples/review",
      "examples/page",
      "tools/pack/test/editor-app",
    ]),
  );
});

test.each(apps)("%s names only what an app of somebody else has", async (app) => {
  const problems: Array<string> = [];
  const kinds = new Set<string>();

  for await (const file of glob(`${app}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json,html,css}`, {
    cwd: root,
    exclude: [`${app}/test/**`, `${app}/dist/**`, "**/node_modules/**"],
  })) {
    kinds.add(extname(file));
    problems.push(...problemsIn(app, file, await readFile(join(root, file), "utf8")));
  }

  const required =
    app === "examples/review"
      ? [".ts", ".json", ".css"]
      : [".ts", ".tsx", ".json", ".html", ".css"];

  expect([...kinds]).toEqual(expect.arrayContaining(required));
  expect(problems).toEqual([]);
});

const inside = `${own}client/inside`;
const outside = "../../../packages/room/src/room.ts";
const unknown = "imports something that nobody can read before it runs";
const notForApps = `names ${inside}, which is not for apps`;
const notThere = `names ${outside}, which a copy of examples/starter does not have`;

const notEntry = (entry: string) => `names @sanguine.build/${entry}, which is not for apps`;

const notADependency = notEntry("proto");

const notHere =
  "names /work/packages/room/src/room.ts, which a copy of examples/starter does not have";

test.each([
  ["page/bad.ts", `import { openOn } from "${inside}";`, notForApps],
  ["page/bad.ts", `import type { Run } from "${inside}";`, notForApps],
  ["page/bad.ts", `import "\\x40sanguine.build/client/inside";`, notForApps],
  ["page/bad.ts", `import "@sanguine.build/checker";`, notEntry("checker")],
  ["page/bad.ts", `import "@sanguine.build/room";`, notEntry("room")],
  ["page/bad.ts", `import "@sanguine.build/proto/v1";`, notEntry("proto/v1")],
  ["page/bad.ts", `import "@sanguine.build/core";`, notEntry("core")],
  ["page/bad.ts", `import "@sanguine.build/checker/worker";`, notEntry("checker/worker")],
  [
    "page/bad.ts",
    `import "@sanguine.build/cloudflare/checker/x";`,
    notEntry("cloudflare/checker/x"),
  ],
  ["page/bad.ts", `import "@sanguine.build/server/inside";`, notEntry("server/inside")],
  ["page/bad.ts", `import inside = require("${inside}");`, notForApps],
  ["page/bad.ts", `export * from "${outside}";`, notThere],
  ["page/bad.ts", `export { openRoom } from "${outside}";`, notThere],
  ["page/bad.mjs", `import "${outside}";`, notThere],
  ["page/bad.cjs", `require("${inside}");`, notForApps],
  ["page/bad.ts", `await import("${inside}");`, notForApps],
  ["page/bad.ts", `await import(\`${inside}\`);`, notForApps],
  ["page/bad.ts", `await import("\\x40sanguine.build/client/inside");`, notForApps],
  ["page/bad.ts", `await import("@sanguine." + "build/client/inside");`, unknown],
  ["page/bad.ts", `await import("" + name + "");`, unknown],
  ["page/bad.ts", "await import(`@sanguine.build/${name}`);", unknown],
  ["page/bad.ts", "await import(name);", unknown],
  ["page/bad.ts", `await import("./plan.ts" as string);`, unknown],
  ["page/bad.ts", `await import(<string>"${inside}");`, unknown],
  ["page/bad.tsx", `await import("${inside}" satisfies string);`, unknown],
  ["page/bad.ts", `await import(name!);`, unknown],
  ["page/vite.config.ts", `export default { alias: { room: "${outside}" } };`, notThere],
  ["page/tsconfig.json", `{ "compilerOptions": { "paths": { "x": ["${outside}"] } } }`, notThere],
  ["page/tsconfig.json", `{ "extends": "${outside}" }`, notThere],
  ["page/package.json", `{ "imports": { "#x": "${inside}" } }`, notForApps],
  ["page/package.json", `{ "imports": { "#x": "@sanguine.build/proto" } }`, notADependency],
  ["page/bad.ts", `import "/work/packages/room/src/room.ts";`, notHere],
  ["page/vite.config.ts", `export default { x: "/work/packages/room/src/room.ts" };`, notHere],
  ["page/index.html", `<script src="file:///work/packages/room/src/room.ts"></script>`, notHere],
  ["page/style.css", `@import url(/work/packages/room/src/room.ts);`, notHere],
  ["page/package.json", `{ "dependencies": { "x": "file:${outside}" } }`, notThere],
  ["page/index.html", `<script type="module" src="${outside}"></script>`, notThere],
  ["page/style.css", `@import url(${outside});`, notThere],
])("%s with %s is found", (name, source, problem) => {
  const file = `examples/starter/${name}`;

  expect(problemsIn("examples/starter", file, source)).toContain(`${file} ${problem}`);
});

test.each([
  ["page/good.ts", `import { Plan } from "../plan.ts";`],
  ["page/good.ts", `import { join } from "node:path"; await import("./late.ts");`],
  ["page/good.ts", `import coreUrl from "@sanguine.build/core/core.wasm?url";`],
  ["page/index.html", `<script type="module" src="/page/main.tsx"></script>`],
  ["page/index.html", `<link rel="stylesheet" href="https://cdn.example.com/packages/a.css">`],
  ["page/index.html", `<link rel="stylesheet" href="//cdn.example.com/x/packages/a.css">`],
  ["page/style.css", `@import url(https://cdn.example.com/npm/packages/a.css);`],
  ["page/good.ts", `await import("https://cdn.example.com/npm/packages/a.js");`],
  ["package.json", `{ "dependencies": { "@sanguine.build/client": "workspace:*" } }`],
])("%s with %s is right", (name, source) => {
  expect(problemsIn("examples/starter", `examples/starter/${name}`, source)).toEqual([]);
});

test("each entry for apps is in its package", async () => {
  for (const entry of forApps) {
    const [name = "", ...rest] = entry.split("/");
    const about = await readFile(join(root, "packages", name, "package.json"), "utf8");

    expect(about).toContain(`"${["."].concat(rest).join("/")}":`);
  }
});
