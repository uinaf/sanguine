import { expect, test } from "vite-plus/test";

import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { openModel } from "../src/model.ts";
import { chunks } from "../src/run.ts";

test.for([1000, 1001, 1002])("the model keeps its promises in seed %d", async (seed) => {
  expect(await checkInvariants(openModel, generate(seed, 60))).toBeNull();
});

test("a log without entries is loaded too", async () => {
  const [empty] = chunks([], 0);
  const ops = [{ tag: "preview", proposals: [] }] as const;

  const stopsAtIt = () => {
    const core = openModel();

    return {
      step: (input: Uint8Array) => {
        if (empty && Buffer.compare(input, empty.bytes) === 0) {
          throw new Error("a load without entries");
        }

        return core.step(input);
      },
    };
  };

  expect(await checkInvariants(openModel, ops)).toBeNull();
  expect(await checkInvariants(stopsAtIt, ops)).toMatchObject({ how: "stops" });
});
