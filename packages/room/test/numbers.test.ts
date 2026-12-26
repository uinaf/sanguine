import { expect, test } from "vite-plus/test";

import { markEach, silenceMs, toldHolds, usualMemory, usualWindows } from "../src/budget.ts";

test.each([
  ["H9: a refusal names 8 held objects", toldHolds, 8],
  ["W2: 16 pages open with the larger window", usualWindows.openingPlaces, 16],
  ["W5: a mark after 32 answers", markEach.answers, 32],
  ["W6: 10 seconds without progress", silenceMs, 10_000],
  ["W8: 512 connections", usualMemory.connections, 512],
  [
    "memory: 8 MiB of pieces for the readers that are behind",
    usualMemory.keptPieceBytes,
    8_388_608,
  ],
])("the room keeps the number of %s", (_, ours, agreed) => {
  expect(ours).toBe(agreed);
});
