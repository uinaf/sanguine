import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import type { Compared } from "../../lab/bench/time/judge.ts";
import { type Report, writeReport } from "../../lab/bench/time/report.ts";
import type { Side } from "../../lab/bench/time/sides.ts";
import { isCostly, readReport } from "../timed-policy.ts";
import { tools } from "../toolchain.ts";

const costs = (path: string, before = "", after = ""): Promise<boolean> =>
  isCostly(path, async () => [before, after]);

const listCostly = async (path: string): Promise<Array<string>> =>
  (await costs(path)) ? [path] : [];

test.each([
  "blood/core/decide.blood",
  "blood/schema/v1.blood",
  "blood/wasm/wasm.blood",
  "packages/client/src/client.ts",
  "packages/core/gen/core.ts",
  "packages/core/package.json",
  "packages/a-new-one/src/deep/file.ts",
  "packages/a-new-one/index.ts",
  "proto/gen/v1.messages.ts",
  "proto/package.json",
  "proto/ts/wire.ts",
  "tools/built.ts",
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
  "proto/gen/v1.schema.json",
  "proto/v1/sanguine.proto",
  "tools/schema/src/blood.ts",
])("%s costs nothing", async (path) => {
  await expect(listCostly(path)).resolves.toEqual([]);
});

const toolchain = (blood: string, wasi: string, zizmor: string): string =>
  `const bloodVersion = "${blood}";\nconst wasiVersion = "${wasi}";\nconst zizmorVersion = "${zizmor}";\n`;

test("only another version of Blood or of its WASI toolchain can cost time", async () => {
  const old = toolchain("0.0.1", "35", "1.0.0");
  const grows = (after: string): Promise<boolean> => costs("tools/toolchain.ts", old, after);

  expect(await grows(toolchain("0.0.2", "35", "1.0.0"))).toBe(true);
  expect(await grows(toolchain("0.0.1", "36", "1.0.0"))).toBe(true);
  expect(await grows(toolchain("0.0.1", "35", "2.0.0"))).toBe(false);
  expect(await grows(old.replace('"0.0.1";', '"0.0.1"; // the newest'))).toBe(false);
});

test("another archive of Blood or of its WASI toolchain can cost time", async () => {
  const old = await readFile(join(import.meta.dirname, "../toolchain.ts"), "utf8");

  const swap = ({ sha256 }: { sha256: string }): Promise<boolean> =>
    costs("tools/toolchain.ts", old, old.replace(sha256, "0".repeat(64)));

  expect(await swap(tools.blood.archives["linux-x64"])).toBe(true);
  expect(await swap(tools.wasi.archives["darwin-arm64"])).toBe(true);
  expect(await swap(tools.zizmor.archives["linux-x64"])).toBe(false);
});

const needs = (kind: string, name: string, version: string): string =>
  `    ${kind}:\n      ${name}:\n        specifier: 'catalog:'\n        version: ${version}\n`;

const lock = (ws: string, valibot: string, types = "1.0.0"): string =>
  [
    ...["importers:", `  lab/bench:\n${needs("dependencies", "ws", ws)}`],
    `  packages/core:\n${needs("dependencies", "valibot", valibot)}${needs("devDependencies", "vite", types)}`,
    `  tools/blood-lint:\n${needs("dependencies", "valibot", types)}`,
    ...["packages:", "  ws@8.0.0:\n    a: b\n", "  ws@8.0.1:\n    a: b\n"],
  ].join("\n\n");

test("only what the packages and the bench get from the lock file can cost time", async () => {
  const old = lock("8.0.0", "1.0.0(typescript@7.0.0)");
  const grows = (after: string): Promise<boolean> => costs("pnpm-lock.yaml", old, after);

  expect(await grows(lock("8.0.1", "1.0.0(typescript@7.0.0)"))).toBe(true);
  expect(await grows(lock("8.0.0", "1.0.1(typescript@7.0.0)"))).toBe(true);
  expect(await grows(lock("8.0.0", "1.0.0(typescript@7.0.1)", "2.0.0"))).toBe(false);
});

const budget = (counts: object, step = "move a card"): string =>
  JSON.stringify({ workloads: { edit: { [step]: { why: "a reason", counts } } } });

test("only a number of the budget that gets larger can cost time", async () => {
  const grows = (after: string): Promise<boolean> =>
    costs("lab/bench/budget.json", budget({ syncs: 3, rows: 2 }), after);

  expect(await grows(budget({ syncs: 1, rows: 3 }))).toBe(true);
  expect(await grows(budget({ syncs: 99, rows: 2 }, "a new name"))).toBe(true);
  expect(await grows(budget({ syncs: 3, rows: 2 }, "a new name"))).toBe(false);
  expect(await grows(budget({ saves: 99, rows: 2 }))).toBe(true);
  expect(await grows(budget({ saves: 3, rows: 2 }))).toBe(false);
  expect(await grows(budget({ syncs: 3, rows: 2, messages: 9 }))).toBe(false);
  expect(await grows(budget({ syncs: 3 }))).toBe(false);
});

const [one, two] = ["1".repeat(40), "2".repeat(40)];

const side = (name: Side["name"], revision: string, plant?: Side["plant"]): Side => ({
  ...{ name, revision, core: "c0de", coreFile: "core.wasm", blood: "0.0.1", plant },
  play: () => Promise.reject(new Error("nobody plays here")),
  run: () => Promise.reject(new Error("nobody runs here")),
});

const slower: Omit<Compared, "answer"> = {
  ...{ workload: "edit", step: "move a card", reading: "timeMs", old: 1, new: 2 },
  ...{ change: 1, lowest: 1, highest: 1, margin: 10, lost: 16, below: 0, blocks: 16 },
};

const write = (now: Side, answer: Report["judged"]["answer"] = "not worse"): string =>
  writeReport({
    ...{ sides: [side("old", one), now], bench: two, blocks: 16, tookMs: 60_000 },
    judged: { answer, compared: [{ ...slower, answer }] },
    attempt: { number: 1, earlier: [] },
    raw: { file: "raw.json", digest: "d1ge57" },
  });

test("one report of the bench is read, and a self-check or a planted build is none", () => {
  const plant = { name: "slow.patch", content: "", digest: "5107" };
  const report = write(side("new", two), "worse");

  expect(readReport(report)).toEqual({ old: one, new: two, answer: "Worse" });
  expect(readReport(report.replaceAll("\n", "\r\n"))?.new).toBe(two);
  expect(readReport(`Slow!\n\n<details>\n\n${report}\n</details>`)?.answer).toBe("Worse");
  expect(readReport(write(side("new", one)))).toBeUndefined();
  expect(readReport(write(side("new", two, plant)))).toBeUndefined();
  expect(readReport(`It was not slower. ${one} ${two}`)).toBeUndefined();
});

test.each<[string, (report: string) => string]>([
  ["a second answer above it", (report) => `**Not worse.** The first attempt\n\n${report}`],
  ["a second report below it", (report) => `${report}\n${report}`],
  ["a comment around it", (report) => `<!--\n${report}\n-->`],
])("a report with %s is not read", (_, change) => {
  expect(readReport(change(write(side("new", two), "worse")))).toBeUndefined();
});
