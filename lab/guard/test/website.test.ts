import { expect, test } from "vite-plus/test";
import { stroke } from "../../../packages/client/src/editor/ink.ts";
import baseline from "../../../apps/www/test/website-baseline.json" with { type: "json" };
import { compareStartup, slowStartup } from "../../../apps/www/test/website-compare.ts";
import { mousePath } from "../../../apps/www/test/website-trace.ts";
import { CouldNotRun } from "../../../tools/exit.ts";

test.each([{ width: 999 }, { version: "different" }])(
  "an unmatched browser sample cannot run the comparison: %j",
  (change) => {
    const samples = baseline.samples.map((sample, index) =>
      index === 0 ? { ...sample, ...change } : sample,
    );

    expect(() => compareStartup(samples)).toThrow(CouldNotRun);
  },
);

test("the pen keeps the middle bend even when both endpoints match", () => {
  const pen = stroke("pen", { x: -100, y: -200 });
  pen({ x: -75, y: -175 });
  pen({ x: -50, y: -200 });
  pen({ x: -25, y: -175 });
  expect(pen({ x: 0, y: -150 })).toBe(mousePath);
});

test("a two second startup delay exceeds the comparison allowance", () => {
  const delayed = baseline.samples.map((sample) => ({ ...sample, readyMs: sample.readyMs + 2000 }));
  expect(() => compareStartup(delayed)).toThrow(/readyMs: .* exceeds baseline/u);
  expect(slowStartup(200, 700)).toBe(false);
  expect(slowStartup(200, 701)).toBe(true);
});
