import { expect, test } from "vite-plus/test";

import { decodeCoreInput } from "../src/messages.ts";
import { aboveCounts, inputAbove } from "../src/raw.ts";

test.for(aboveCounts)("the codec refuses %s for its count and nothing else", (name) => {
  const input = decodeCoreInput(inputAbove(name));

  expect(input).toMatchObject({ ok: false, refusal: { reason: "too_many" } });
});
