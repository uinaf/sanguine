import { expect, test } from "vite-plus/test";

import { pauseIn } from "../page/pause.ts";

test.each([
  [false, false, false, ""],
  [true, false, false, ". Your changes wait for a minute"],
  [false, true, false, ". The changes of a closed tab wait for a minute"],
  [true, true, false, ". Your changes and those of a closed tab wait for a minute"],
  [false, false, true, ". You write faster than this canvas can save. Your changes wait"],
  [true, false, true, ". Your changes wait for a minute"],
])(
  "own edits wait: %s, those of a closed tab: %s, too fast: %s",
  (isPaused, isClosedTabPaused, isSlowed, words) => {
    expect(pauseIn({ isPaused, isClosedTabPaused, isSlowed })).toBe(words);
  },
);
