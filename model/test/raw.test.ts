import { expect, test } from "vite-plus/test";

import { decodeCoreInput } from "../src/messages.ts";
import { aboveCounts, badEnds, inputAbove } from "../src/raw.ts";

test.for(aboveCounts)("the codec refuses %s for its count and nothing else", (name) => {
  const input = decodeCoreInput(inputAbove(name));

  expect(input).toMatchObject({ ok: false, refusal: { reason: "too_many" } });
});

test("only what its name says is wrong in an end of access", () => {
  const { right, ...wrong } = badEnds;
  const reasons = Object.values(wrong).map((bytes) => decodeCoreInput(bytes));

  expect(decodeCoreInput(right)).toMatchObject({ ok: true });
  expect(reasons).toMatchObject([{ ok: false }, { ok: false }, { ok: false }]);
});
