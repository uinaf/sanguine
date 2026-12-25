import { brotliCompressSync, constants } from "node:zlib";

import type { Budget } from "./budget.ts";

export type Sizes = Budget["mostBytesOfTheCore"];

/** Every page downloads the core. `plain` is what it compiles, `brotli` what a good host sends. */
export const sizesOf = (core: Uint8Array): Sizes => ({
  plain: core.length,
  brotli: brotliCompressSync(core, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_SIZE_HINT]: core.length,
    },
  }).length,
});

const names = ["plain", "brotli"] as const;

const inWords = { plain: "bytes", brotli: "bytes with brotli" };

export const saySizes = (most: Sizes, now: Sizes): string =>
  `core.wasm has ${names.map((name) => `${now[name]} of at most ${most[name]} ${inWords[name]}`).join(", and ")}`;

/** Without the present size, so that a planted break does not change with every core. */
export function findTooLarge(
  most: Sizes,
  now: Sizes,
): { expected: string; got: string } | undefined {
  const large = names.filter((name) => now[name] > most[name]);

  const say = (words: string): string =>
    large.map((name) => `${words} ${most[name]} ${inWords[name]}`).join(", ");

  return large.length === 0 ? undefined : { expected: say("at most"), got: say("more than") };
}
