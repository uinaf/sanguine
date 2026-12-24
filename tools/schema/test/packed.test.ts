import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { array, looseObject, object, parse, record, string } from "valibot";
import { expect, test } from "vite-plus/test";

const root = resolve(import.meta.dirname, "../../..");
const run = promisify(execFile);
const Manifest = looseObject({ exports: record(string(), string()) });
const Packed = looseObject({ files: array(object({ path: string() })) });

const packages = [
  {
    folder: "proto",
    exports: {
      "./v1": "./gen/v1.ts",
      "./v1/open": "./ts/open-v1.ts",
      "./v1/parts": "./ts/parts-v1.ts",
      "./v1/schema.json": "./gen/v1.schema.json",
    },
    files: [
      "LICENSE",
      "gen/v1.messages.ts",
      "gen/v1.schema.json",
      "gen/v1.ts",
      "limits.proto",
      "package.json",
      "ts/inflate.ts",
      "ts/open-v1.ts",
      "ts/parts-v1.ts",
      "ts/wire.ts",
      "v1/sanguine.proto",
    ],
  },
  {
    folder: "packages/core",
    exports: { ".": "./src/core.ts" },
    files: ["LICENSE", "gen/core.ts", "package.json", "src/core.ts"],
  },
];

for (const { folder, exports, files } of packages) {
  test(`${folder} exports and packs only what is on this list`, async () => {
    const at = join(root, folder);
    const manifest = parse(Manifest, JSON.parse(await readFile(join(at, "package.json"), "utf8")));

    expect(manifest.exports).toEqual(exports);

    const { stdout } = await run("pnpm", ["pack", "--dry-run", "--json"], { cwd: at });
    const packed = parse(Packed, JSON.parse(stdout));

    expect(packed.files.map(({ path }) => path).toSorted()).toEqual(files);
  });
}

test("the package of the core gives out no codec of its messages", async () => {
  const core = await import("../../../packages/core/src/core.ts");

  expect(Object.keys(core).toSorted()).toEqual([
    "CoreTrapped",
    "DropReason",
    "StateCopy",
    "ask",
    "maxBytes",
    "maxItems",
    "openCore",
  ]);
});
