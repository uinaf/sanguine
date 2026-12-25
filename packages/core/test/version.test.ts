import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { object, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { ask, type Core, openCore } from "../src/core.ts";
import { version } from "../src/version.ts";

test("the version in the code is the one of the package", async () => {
  const manifest = await readFile(join(import.meta.dirname, "../package.json"), "utf8");

  expect(version).toBe(parse(object({ version: string() }), JSON.parse(manifest)).version);
});

test("a core of another version gets no input, and the error says what to do", async () => {
  const core = await openCore(await WebAssembly.compile(await readBuilt("core")));
  const inputs: Array<Uint8Array> = [];

  const other = {
    version: "0.0.1",
    step: (input: Uint8Array) => {
      inputs.push(input);

      return core.step(input);
    },
  };

  const load = { case: "load", value: { after: 0, entries: [] } } as const;

  const answer = (core: Core) => {
    try {
      return ask(core, load).case;
    } catch (error) {
      return Error.isError(error) ? error.message : "no error";
    }
  };

  expect(answer(other)).toBe(
    `@sanguine.build/core 0.0.1 opened this canvas, but the client or the room needs ${version}. Install the same version of all @sanguine.build packages. If a lock file holds an old one, run "npm install" or "pnpm add" with NAME@VERSION for each.`,
  );
  expect(inputs).toEqual([]);
  expect(answer({ ...other, version })).toBe("done");
  expect(inputs).toHaveLength(1);
});
