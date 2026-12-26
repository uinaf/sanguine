import { expect, test } from "vite-plus/test";

import { usualWindows } from "../src/budget.ts";
import { openReader } from "../src/window.ts";
import { newClock } from "./harness.ts";

test("a reader whose next piece does not fit does not look for it again", () => {
  let looks = 0;
  const bytes = new Uint8Array(usualWindows.bytes * 0.75);

  const reader = openReader(0, {
    pieces: {
      at: ({ position }) => {
        looks += 1;

        return { bytes, next: { position: position + 1, offset: 0 } };
      },
      isEnd: () => false,
      tidy: () => {},
    },
    clock: newClock(),
    newMark: () => new Uint8Array(8),
    windows: usualWindows,
    write: () => {},
    isSilent: () => {},
    borrow: () => undefined,
    mayShow: () => true,
  });

  reader.more();

  const before = looks;

  for (let time = 0; time < 10; time += 1) {
    reader.more();
  }

  expect(before).toBeGreaterThan(0);
  expect(looks).toBe(before);
});
