import { expect, test } from "vite-plus/test";

import { setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = { reached: 9, next: "nothing" };

test("the main demo on the public packages gets exactly as far as its mark", async () => {
  expect(await playSteps(steps, await setStage())).toEqual(mark);
});
