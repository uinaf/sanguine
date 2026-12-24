import { expect, test } from "vite-plus/test";

import { CoreTrapped } from "../src/core.ts";
import { decide, newCore, tell } from "./words.ts";

test("a core that ran out of memory gets no more inputs, and another one goes on", async () => {
  const [core, other] = [await newCore(), await newCore()];

  expect(tell(core, decide())).toBe("nothing");
  expect(() => core.step(new Uint8Array(4_200_000_000))).toThrow(CoreTrapped);
  expect(() => tell(core, decide())).toThrow("the core stopped and gets no more inputs");
  expect(tell(other, decide())).toBe("nothing");
});
