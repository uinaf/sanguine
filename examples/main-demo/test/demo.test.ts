import { expect, test } from "vite-plus/test";

import { ways } from "./places.ts";
import { setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = { reached: 9, next: "nothing" };

test.each(ways)("the main demo with $name gets exactly as far as its mark", async (way) => {
  expect(await playSteps(steps, await setStage(way))).toEqual(mark);
});
