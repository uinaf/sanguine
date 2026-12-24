import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { bigint, function_ as callable, instance, object, parse } from "valibot";

import type { Core } from "./core.ts";

const alignment = 16;

const Exports = object({
  memory: instance(WebAssembly.Memory),
  __wasm_call_ctors: callable(),
  blood_alloc: callable(),
  blood_free: callable(),
  sanguine_open: callable(),
  sanguine_step: callable(),
  sanguine_output: callable(),
});

const file = join(import.meta.dirname, "../../blood/dist/core.wasm");

if (!existsSync(file)) {
  throw new Error("the Blood core is not built. Run: pnpm run prelab");
}

const module = new WebAssembly.Module(readFileSync(file));

/** The core that ships. It follows `blood/wasm/README.md`, because the host package opens a core later. */
export const openCore = (): Core => {
  const core = parse(Exports, { ...new WebAssembly.Instance(module, {}).exports });

  core.__wasm_call_ctors();

  const canvas = parse(bigint(), core.sanguine_open());

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const room = Math.max(size, 1);
    const at = Number(core.blood_alloc(room, alignment)) >>> 0;

    if (at === 0) {
      throw new RangeError(`the core has no room for ${size} bytes`);
    }

    const result = work(at);
    core.blood_free(at, room);

    return result;
  };

  return {
    step: (input) => {
      const size = withBuffer(input.length, (at) => {
        new Uint8Array(core.memory.buffer).set(input, at);

        return Number(core.sanguine_step(canvas, at, input.length)) >>> 0;
      });

      return withBuffer(size, (at) => {
        core.sanguine_output(canvas, at, size);

        return new Uint8Array(core.memory.buffer).slice(at, at + size);
      });
    },
  };
};
