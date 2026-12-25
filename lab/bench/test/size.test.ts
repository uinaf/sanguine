import { expect, test } from "vite-plus/test";

import { findTooLarge, saySizes, sizesOf } from "../size.ts";

const most = { plain: 400, brotli: 100 };

test("a core at both limits is small enough, and one byte more is not", () => {
  expect(findTooLarge(most, { plain: 400, brotli: 100 })).toBeUndefined();
  expect(findTooLarge(most, { plain: 401, brotli: 100 })).toEqual({
    expected: "at most 400 bytes",
    got: "more than 400 bytes",
  });
  expect(findTooLarge(most, { plain: 401, brotli: 101 })).toEqual({
    expected: "at most 400 bytes, at most 100 bytes with brotli",
    got: "more than 400 bytes, more than 100 bytes with brotli",
  });
});

test("the message has the present sizes beside the limits", () => {
  const now = sizesOf(new Uint8Array(10_000));

  expect(now.plain).toBe(10_000);
  expect(now.brotli).toBeLessThan(100);
  expect(saySizes(most, { plain: 300, brotli: 80 })).toBe(
    "core.wasm has 300 of at most 400 bytes, and 80 of at most 100 bytes with brotli",
  );
});
