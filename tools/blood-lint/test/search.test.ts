import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { runCases } from "../search/compile.ts";

let folder = "";

const birds = (number: number): string => `pub fn case() -> u64 { ${number}u64 }`;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-search-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

test("the search uses no store that the shell names", async () => {
  vi.stubEnv("BLOOD_DB", join(folder, "store"));

  const found = await runCases([{ id: "birds", text: birds(42) }], false).catch(String);

  expect(await readdir(folder), "what the search left at the place of the shell").toEqual([]);
  expect(found).toEqual(new Map([["birds", { tag: "ran", wasm: "42", native: undefined }]]));
});

test("a build that takes too long is never called refused", async () => {
  await expect(runCases([{ id: "birds", text: birds(42) }], false, 1)).rejects.toThrow(
    "the build of birds took longer than 1 ms",
  );
});
