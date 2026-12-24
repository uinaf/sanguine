import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { findProgram } from "../../blood.ts";
import { thisCheckout } from "../../checkout.ts";
import { toolEnvironment, tools } from "../../toolchain.ts";
import { runCases } from "../search/compile.ts";

const { root } = thisCheckout();
let folder = "";

const birds = (number: number): string => `pub fn case() -> u64 { ${number}u64 }`;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-search-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

async function contentsOf(place: string): Promise<string> {
  const entries = await readdir(place, { recursive: true, withFileTypes: true });

  const files = entries
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name))
    .toSorted();

  const lines = await Promise.all(
    files.map(async (file) => {
      const bytes = await readFile(file);

      return `${file} ${bytes.length} ${createHash("sha256").update(bytes).digest("hex")}`;
    }),
  );

  return lines.join("\n");
}

test("the search runs the program that it was given, whatever an older store holds", async () => {
  const store = join(folder, "store");

  const files = {
    "workspace.blood": 'Workspace { members: ["near", "far"] }\n',
    "far/package.blood": 'Package { name: "far", caps: [] }\n',
    "far/far.blood": "namespace far\n",
    "near/package.blood":
      'Package { name: "search", caps: [.Stdio], ffi: Ffi { symbols: ["pick"] } }\n',
    "near/birds.blood": `namespace birds\n${birds(11)}`,
    "near/all.blood": `namespace all
@export("pick")
pub fn pick(index: u64) -> u64 {
    match index {
        0u64 => birds.case()
        _ => 0u64
    }
}
`,
  };

  await Promise.all(["near", "far", ".git"].map((name) => mkdir(join(folder, name))));
  await Promise.all(
    Object.entries(files).map(([name, text]) => writeFile(join(folder, name), text)),
  );
  execFileSync(findProgram(root, tools.blood, "blood"), ["--db", store, "check"], {
    cwd: folder,
    env: { ...process.env, ...toolEnvironment(root) },
  });

  const before = await contentsOf(store);

  vi.stubEnv("BLOOD_DB", store);

  const found = await runCases([{ id: "birds", text: birds(42) }], false).catch(String);
  const isSame = (await contentsOf(store)) === before;

  expect(isSame ? "the older store is as it was" : "the search wrote to the older store").toBe(
    "the older store is as it was",
  );
  expect(found).toEqual(new Map([["birds", { tag: "ran", wasm: "42", native: undefined }]]));
});

test("a build that takes too long is never called refused", async () => {
  await expect(runCases([{ id: "birds", text: birds(42) }], false, 1)).rejects.toThrow(
    "the build of birds took longer than 1 ms",
  );
});

test("a native build without a compiler says what Blood misses", async () => {
  vi.stubEnv("BLOOD_CC", join(folder, "clang"));
  await expect(runCases([{ id: "birds", text: birds(42) }], true)).rejects.toThrow(
    "the native build failed: error: [lower] rejected emit: could not start",
  );
});
