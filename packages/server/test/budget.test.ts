import { expect, test } from "vite-plus/test";

import { lowBelow } from "../src/budget.ts";

const mib = 1024 * 1024;

test.each([
  ["a very small disk", 512, 128],
  ["a disk of 1 GiB", 1024, 128],
  ["a disk of 5 GiB", 5120, 512],
  ["a disk of 1 TiB", 1024 * 1024, 1024],
  ["a disk that tells nothing", Infinity, 1024],
])("%s: %s MiB warn below %s MiB", (_, disk, below) => {
  expect(lowBelow(disk * mib)).toBe(below * mib);
});
