import { afterEach, expect, test, vi } from "vite-plus/test";

import { countAll } from "../counts.ts";
import { workloads } from "../workloads.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

const timesFaster = 1000;

const fastClock = `
const { now } = performance;
performance.now = () => now.call(performance) * ${timesFaster};
`;

test("a slow computer does not make a claim too old", { timeout: 90_000 }, async () => {
  vi.stubEnv("NODE_OPTIONS", `--import data:text/javascript,${encodeURIComponent(fastClock)}`);

  const small = workloads.filter(({ name }) => name === "edit");

  expect(small).toHaveLength(1);
  expect(await countAll(small)).toMatchObject({ tag: "right" });
});
