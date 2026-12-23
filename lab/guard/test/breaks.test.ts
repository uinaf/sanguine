import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vite-plus/test";

import { type Break, breaksFolder, judge, readBreak, readBreaks, tryBreak } from "../breaks.ts";

const folders: Array<string> = [];

afterEach(async () => {
  for (const folder of folders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

async function changed(from: string, to: string): Promise<{ planted: Break; core: string }> {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-guard-"));
  const file = join(folder, "changed.patch");
  const good = await readFile(join(breaksFolder, "fields-are-not-sorted.patch"), "utf8");

  folders.push(folder);
  expect(good).toContain(from);
  await writeFile(file, good.replace(from, to));

  return { planted: await readBreak(file), core: join(folder, "core.wasm") };
}

test("a patch that no longer applies could not run", async () => {
  const { planted, core } = await changed("-    fields.sort_by", "-    fields.sort_long_ago_by");

  expect(await tryBreak(planted, core)).toMatchObject({
    tag: "could not run",
    why: expect.stringContaining("the patch does not apply"),
  });
});

test("a break without the test that must catch it could not run", async () => {
  const { planted, core } = await changed("Test: ", "Tested: ");

  expect(await tryBreak(planted, core)).toMatchObject({ tag: "could not run" });
});

test("a break counts as caught only by its own test and message", async () => {
  const { planted } = await changed("Break: ", "Break: ");
  const right = { test: planted.test, message: `AssertionError: expected 'x' ${planted.message}` };

  expect(judge(planted, [right])).toEqual({ tag: "caught" });
  expect(judge(planted, [])).toMatchObject({ tag: "survived" });
  expect(judge(planted, [{ ...right, test: "another" }])).toMatchObject({ tag: "survived" });
  expect(judge(planted, [{ ...right, message: "timeout" }])).toMatchObject({ tag: "survived" });
});

test("every break says what is wrong, which rule it breaks and which test must fail", async () => {
  const breaks = await readBreaks();

  expect(breaks.length).toBeGreaterThan(0);

  for (const { what, promise, rule, test: name, message } of breaks) {
    expect([what, promise, rule, name, message]).not.toContain("");
  }
});
