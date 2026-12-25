import { expect, test } from "vite-plus/test";

import { pauseIn } from "../page/pause.ts";

test.each([
  [false, false, null, ""],
  [true, false, null, ". Your changes wait for a minute"],
  [false, true, null, ". The changes of a closed tab wait for a minute"],
  [true, true, null, ". Your changes and those of a closed tab wait for a minute"],
  [false, false, "too_fast", ". You write faster than this canvas can save. Your changes wait"],
  [false, false, "server_quiet", ". This canvas cannot save right now. Your changes wait"],
  [false, false, "read_only", ". This canvas can only be read right now. Your changes wait"],
  [true, false, "too_fast", ". Your changes wait for a minute"],
] as const)(
  "own edits wait: %s, those of a closed tab: %s, late: %s",
  (isPaused, isClosedTabPaused, whyLate, words) => {
    expect(pauseIn({ isPaused, isClosedTabPaused, whyLate })).toBe(words);
  },
);
