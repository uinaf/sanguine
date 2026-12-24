import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { findAliases } from "./aliases.ts";

const INSTEAD = "import by the name of the package instead";
const ONLY = 'it may extend only the root file, "../tsconfig.json"';

test("no file of the workspace gives a module a second name", () => {
  expect(findAliases(resolve(import.meta.dirname, "../../.."))).toEqual([]);
});

const files: ReadonlyArray<
  readonly [path: string, source: string, problems: ReadonlyArray<string>]
> = [
  ["a/tsconfig.json", '{ "extends": "../tsconfig.json", "include": ["src"] }', []],
  ["a/package.json", '{ "name": "a", "exports": "./a.ts" }', []],
  ["a/node_modules/b/package.json", '{ "imports": { "#b": "./b.js" } }', []],
  [
    "a/tsconfig.json",
    '{ "compilerOptions": { "paths": { "b/*": ["../b/*"] } } }',
    [`has paths: ${INSTEAD}`],
  ],
  ["a/tsconfig.json", '{ "compilerOptions": { "baseUrl": ".." } }', [`has baseUrl: ${INSTEAD}`]],
  ["tsconfig.base.json", '{ "compilerOptions": { "paths": {} } }', [`has paths: ${INSTEAD}`]],
  ["jsconfig.json", '{ "compilerOptions": { "paths": {} } }', [`has paths: ${INSTEAD}`]],
  ["a/tsconfig.json", '{ "extends": "./tsconfig.json" }', [`extends "./tsconfig.json": ${ONLY}`]],
  [
    "a/tsconfig.json",
    '{ "extends": ["../tsconfig.json"] }',
    [`extends ["../tsconfig.json"]: ${ONLY}`],
  ],
  [
    "packages/client/tsconfig.json",
    '{ "extends": "../../.config/tsconfig.json" }',
    [
      'extends "../../.config/tsconfig.json": it may extend only the root file, "../../tsconfig.json"',
    ],
  ],
  [
    "packages/client/tsconfig.json",
    '{ "extends": "../../dist/tsconfig.json" }',
    ['extends "../../dist/tsconfig.json": it may extend only the root file, "../../tsconfig.json"'],
  ],
  [
    "tsconfig.json",
    '{ "extends": "tsconfig.json" }',
    ['extends "tsconfig.json": a file in the root extends nothing'],
  ],
  ["a/tsconfig.json", "{} // paths", ["is no plain JSON, so nobody checks it"]],
  ["a/package.json", '{ "imports": { "#b": "../b/b.ts" } }', [`has imports: ${INSTEAD}`]],
];

for (const [path, source, problems] of files) {
  test(`${problems.length === 0 ? "fine" : "refused"}: ${path} with ${source}`, async () => {
    const root = await mkdtemp(join(tmpdir(), "aliases-"));

    try {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), source);

      expect(findAliases(root)).toEqual(problems.map((what) => `${path} ${what}`));
    } finally {
      await rm(root, { recursive: true });
    }
  });
}
