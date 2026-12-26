import { expect, test } from "vite-plus/test";

import { fullPage, fullPart } from "../src/fixed-full.ts";
import { ann } from "../src/story.ts";

const shorter = ann.id.slice(1);

test.for([
  ["a part of a snapshot", fullPart, 262_144, "message_too_large"],
  ["a page", fullPage, 4_194_304, "too_long"],
] as const)("%s has exactly the most bytes, and then one more", ([, full, most, reason]) => {
  expect(full.bytesWith(0)).toBe(most);
  expect(full.bytesWith(-1)).toBe(most - 1);
  expect(full.bytesWith(1, shorter), "one byte more there, and one less in the writer").toBe(most);
  expect(() => full.bytesWith(1)).toThrow(reason);
});
