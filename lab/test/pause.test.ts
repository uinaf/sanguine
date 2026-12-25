import { expect, test } from "vite-plus/test";

import { pauseIn } from "../page/pause.ts";

test.each([
  [false, false, ""],
  [true, false, ". Your changes wait for a minute"],
  [false, true, ". The changes of a closed tab wait for a minute"],
  [true, true, ". Your changes and those of a closed tab wait for a minute"],
])("own edits wait: %s, those of a closed tab: %s", (isPaused, isClosedTabPaused, words) => {
  expect(pauseIn({ isPaused, isClosedTabPaused })).toBe(words);
});
