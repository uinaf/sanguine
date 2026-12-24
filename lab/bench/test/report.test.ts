import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { type Kept, keepAttempt } from "../time/attempts.ts";
import { type Report, writeReport } from "../time/report.ts";
import type { Side } from "../time/sides.ts";

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-attempts-"));
});

afterEach(() => rm(folder, { recursive: true, force: true }));

const keep = (plant?: string): Promise<Kept> =>
  keepAttempt(folder, folder, {
    ...{ machine: "a machine", started: "2026-01-01T00:00:00Z", blocks: 12 },
    comparison: {
      old: "one",
      new: "two",
      bench: "two",
      ...(plant === undefined ? null : { plant }),
    },
  });

test("each attempt at the same comparison is kept and counted", async () => {
  const first = await keep();
  const { file, digest } = await first.end({ ended: "worse", readings: {} });

  await keep();

  const third = await keep();

  expect([first.number, first.earlier]).toEqual([1, []]);
  expect([third.number, third.earlier]).toEqual([3, ["worse", "stopped before the end"]]);
  expect((await keep("a patch")).number).toBe(1);
  expect(digest).toMatch(/^[0-9a-f]{64}$/u);
  expect(JSON.parse(await readFile(join(folder, file), "utf8"))).toMatchObject({ ended: "worse" });
});

const side = (name: Side["name"], revision: string, plant?: Side["plant"]): Side => ({
  ...{ name, revision, core: "c0de", coreFile: "core.wasm", blood: "0.0.1", plant },
  play: () => Promise.reject(new Error("nobody plays here")),
  run: () => Promise.reject(new Error("nobody runs here")),
});

const write = (sides: ReadonlyArray<Side>): string =>
  writeReport({
    ...{ sides, bench: "two", blocks: 12, tookMs: 60_000 },
    judged: { answer: "not worse", compared: [] },
    attempt: { number: 2, earlier: ["cannot tell"] },
    raw: { file: "raw.json", digest: "d1ge57" },
  } satisfies Report);

test("a report names a self-check, a planted change and the earlier attempts", () => {
  const change = write([side("old", "one"), side("new", "two")]);

  const planted = write([
    side("old", "one"),
    side("new", "one", { name: "slow.patch", content: "", digest: "5107" }),
  ]);

  expect(write([side("old", "one"), side("new", "one")])).toMatch(/^Self-check: /u);
  expect(change).toMatch(/^\*\*Not worse\.\*\*/u);
  expect(change).toContain(
    "**Attempt:** 2 at this comparison in this checkout. Before it: cannot tell",
  );
  expect(change).toContain("raw.json, SHA-256 d1ge57");
  expect(planted).toMatch(/^\*\*Not worse/u);
  expect(planted).toContain("slow.patch, SHA-256 5107");
});
