import { compare } from "../src/compare.ts";
import { generate } from "../src/generate.ts";
import { openCore as openFixture } from "./fixture-core.ts";

export const firstInputOf = (seed: number): Uint8Array => {
  let first = new Uint8Array();
  let count = 0;

  compare(
    () => {
      const core = openFixture();

      return {
        step: (input) => {
          first = count === 0 ? Uint8Array.from(input) : first;
          count += 1;

          return core.step(input);
        },
      };
    },
    generate(seed, 40),
  );

  return first;
};
