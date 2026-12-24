import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { parse, record, string, unknown } from "valibot";
import { expect, test } from "vite-plus/test";

const root = resolve(import.meta.dirname, "../../..");
const run = promisify(execFile);
const entryFields = new Set("exports imports bin main module browser types typings".split(" "));

const WHY =
  "Take out what no user needs. Change this list only for something that we promise to users";

const packages = [
  {
    folder: "proto",
    exports: {
      "./v1": "./gen/v1.ts",
      "./v1/open": "./ts/open-v1.ts",
      "./v1/parts": "./gen/v1.parts.ts",
      "./v1/schema.json": "./gen/v1.schema.json",
    },
    files: [
      "LICENSE",
      "gen/v1.messages.ts",
      "gen/v1.parts.ts",
      "gen/v1.schema.json",
      "gen/v1.ts",
      "limits.proto",
      "package.json",
      "ts/inflate.ts",
      "ts/open-v1.ts",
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

const pack = async (folder: string) => {
  const to = await mkdtemp(join(tmpdir(), "packed-"));

  try {
    await run("pnpm", ["pack", "--pack-destination", to], { cwd: join(root, folder) });

    const [name = ""] = await readdir(to);

    const tar = async (...args: ReadonlyArray<string>) =>
      (await run("tar", [...args], { cwd: to })).stdout;

    const listed = await tar("-tzf", name);
    const manifest: unknown = JSON.parse(await tar("-xzOf", name, "package/package.json"));

    return {
      files: listed
        .trim()
        .split("\n")
        .map((path) => path.replace("package/", "")),
      entries: Object.fromEntries(
        Object.entries(parse(record(string(), unknown()), manifest)).filter(([field]) =>
          entryFields.has(field),
        ),
      ),
    };
  } finally {
    await rm(to, { recursive: true });
  }
};

for (const { folder, exports, files } of packages) {
  test(`a user of the packed ${folder} gets only what is on this list`, async () => {
    const packed = await pack(folder);

    expect(packed.entries, WHY).toEqual({ exports });
    expect(packed.files.toSorted(), WHY).toEqual(files);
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
