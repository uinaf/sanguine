import { expect, test } from "vite-plus/test";

import { type Report, writeReport } from "../../lab/bench/time/report.ts";
import type { Side } from "../../lab/bench/time/sides.ts";
import { isCostly, readReport } from "../timed-policy.ts";

const costs = (path: string, before = "", after = ""): Promise<boolean> =>
  isCostly(path, async () => ({ before, after }));

const listCostly = async (path: string): Promise<Array<string>> =>
  (await costs(path)) ? [path] : [];

test.each([
  "blood/core/decide.blood",
  "blood/schema/v1.blood",
  "blood/wasm/wasm.blood",
  "packages/client/src/client.ts",
  "packages/core/gen/core.ts",
  "packages/a-new-one/src/deep/file.ts",
  "proto/gen/v1.messages.ts",
  "proto/ts/wire.ts",
])("%s can cost time", async (path) => {
  await expect(listCostly(path)).resolves.toEqual([path]);
});

test.each([
  "README.md",
  "blood/wasm/README.md",
  "blood/schema-check/check.blood",
  "lab/page/page.ts",
  "lab/server.ts",
  "packages/client/test/client.test.ts",
  "packages/core/package.json",
  "proto/gen/v1.schema.json",
  "proto/v1/sanguine.proto",
  "tools/schema/src/blood.ts",
])("%s costs nothing", async (path) => {
  await expect(listCostly(path)).resolves.toEqual([]);
});

const toolchain = (blood: string, wasi: string, zizmor: string): string =>
  `const bloodVersion = "${blood}";\nconst wasiVersion = "${wasi}";\nconst zizmorVersion = "${zizmor}";\n`;

test("only another version of Blood, of its WASI toolchain or of ws can cost time", async () => {
  const tools = "tools/toolchain.ts";
  const old = toolchain("0.0.1", "35", "1.0.0");

  expect(await costs(tools, old, toolchain("0.0.2", "35", "1.0.0"))).toBe(true);
  expect(await costs(tools, old, toolchain("0.0.1", "36", "1.0.0"))).toBe(true);
  expect(await costs(tools, old, `// new\n${toolchain("0.0.1", "35", "2.0.0")}`)).toBe(false);

  const lock = (ws: string, types: string): string =>
    `packages:\n\n  '@types/ws@${types}':\n    a: b\n\n  ws@${ws}:\n    a: b\n`;

  expect(await costs("pnpm-lock.yaml", lock("8.0.0", "1.0.0"), lock("8.0.1", "1.0.0"))).toBe(true);
  expect(await costs("pnpm-lock.yaml", lock("8.0.0", "1.0.0"), lock("8.0.0", "1.0.1"))).toBe(false);
});

test("only a number of the budget that gets larger can cost time", async () => {
  const budget = (counts: object, why = "old"): string =>
    JSON.stringify({ workloads: { edit: { "move a card": { why, counts } } } });

  const grows = (after: string): Promise<boolean> =>
    costs("lab/bench/budget.json", budget({ syncs: 3, rows: 2 }), after);

  expect(await grows(budget({ syncs: 3, rows: 3 }))).toBe(true);
  expect(await grows(budget({ syncs: 1, rows: 3 }))).toBe(true);
  expect(await grows("<<<<<<< ours")).toBe(true);
  expect(await grows(budget({ syncs: 1, rows: 2 }, "new"))).toBe(false);
  expect(await grows(budget({ syncs: 3, rows: 2, messages: 9 }))).toBe(false);
  expect(await grows(budget({ syncs: 3 }))).toBe(false);
});

const [one, two] = ["1".repeat(40), "2".repeat(40)];

const side = (name: Side["name"], revision: string, plant?: Side["plant"]): Side => ({
  ...{ name, revision, core: "c0de", coreFile: "core.wasm", blood: "0.0.1", plant },
  play: () => Promise.reject(new Error("nobody plays here")),
  run: () => Promise.reject(new Error("nobody runs here")),
});

const write = (now: Side, answer: Report["judged"]["answer"] = "not worse"): string =>
  writeReport({
    ...{ sides: [side("old", one), now], bench: two, blocks: 16, tookMs: 60_000 },
    judged: { answer, compared: [] },
    attempt: { number: 1, earlier: [] },
    raw: { file: "raw.json", digest: "d1ge57" },
  });

test("a report of the bench is read, and a self-check or a planted build is none", () => {
  const plant = { name: "slow.patch", content: "", digest: "5107" };

  expect(readReport(write(side("new", two)))).toEqual({ old: one, new: two, answer: "Not worse" });
  expect(readReport(write(side("new", two)).replaceAll("\n", "\r\n"))?.new).toBe(two);
  expect(readReport(write(side("new", one)))).toBeUndefined();
  expect(readReport(write(side("new", two, plant)))).toBeUndefined();
  expect(readReport(`It was not slower. ${one} ${two}`)).toBeUndefined();
});
