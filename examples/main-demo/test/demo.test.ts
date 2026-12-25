import { expect, test } from "vite-plus/test";

import { setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = {
  reached: 3,
  next: "step 4, the button for the undo: wanted the name of the run, got a test that does not look yet",
};

test("the main demo on the public packages gets exactly as far as its mark", async () => {
  expect(await playSteps(steps, await setStage())).toEqual(mark);
});
