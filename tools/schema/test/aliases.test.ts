import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { findAliases } from "./aliases.ts";

const INSTEAD = "import by the name of the package instead";

test("no file of the workspace gives a module a second name", () => {
  expect(findAliases(resolve(import.meta.dirname, "../../.."))).toEqual([]);
});

const files: ReadonlyArray<
  readonly [path: string, source: string, problems: ReadonlyArray<string>]
> = [
  ["a/tsconfig.json", '{ "extends": "../tsconfig.json", "include": ["src"] }', []],
  ["a/package.json", '{ "name": "a", "exports": "./a.ts" }', []],
  ["a/node_modules/b/package.json", '{ "imports": { "#b": "./b.js" } }', []],
  ["a/tsconfig.json", '{ "compilerOptions": { "paths": { "b/*": ["../b/*"] } } }', ["has paths"]],
  ["a/tsconfig.json", '{ "compilerOptions": { "baseUrl": ".." } }', ["has baseUrl"]],
  ["tsconfig.base.json", '{ "compilerOptions": { "paths": {} } }', ["has paths"]],
  ["jsconfig.json", '{ "compilerOptions": { "paths": {} } }', ["has paths"]],
  ["a/tsconfig.json", '{ "extends": "./base.json" }', ["extends ./base.json"]],
  ["a/tsconfig.json", '{ "extends": ["../tsconfig.json", "b"] }', ["extends b"]],
  ["a/tsconfig.json", "{} // paths", ["is no plain JSON, so nobody checks it"]],
  ["a/package.json", '{ "imports": { "#b": "../b/b.ts" } }', ["has imports"]],
];

for (const [path, source, problems] of files) {
  test(`${problems.length === 0 ? "fine" : "refused"}: ${path} with ${source}`, async () => {
    const root = await mkdtemp(join(tmpdir(), "aliases-"));

    try {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), source);

      expect(findAliases(root)).toEqual(problems.map((what) => `${path} ${what}: ${INSTEAD}`));
    } finally {
      await rm(root, { recursive: true });
    }
  });
}
