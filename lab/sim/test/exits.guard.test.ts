import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { expect, test, vi } from "vite-plus/test";

import { sayLenient } from "../src/command.ts";
import { toToken } from "../src/story.ts";
import { broken } from "../src/verdict.ts";
import { breaks, plants, sim, simIn } from "./run.ts";

const calmStory = toToken({
  ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 2000 },
  steps: [{ do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 }],
});

test.each([
  {
    name: "every promise is kept",
    code: 0,
    args: ["--stories", "3", "--partial"],
    says: "Stories with trouble: 0",
  },
  {
    name: "a new tab does not go on with the edits of a closed one",
    code: 20,
    args: [
      ...["--break", join(plants, "a-closed-tab-takes-its-edits-along.patch"), "--real"],
      ...["--stories", "1", "--quick", "--partial"],
    ],
    says: "Broken promise every-edit-ends: the page forgot an edit",
  },
  {
    name: "a run whose time is over before it has played enough",
    code: 6,
    args: ["--minutes", "0.001", "--least", "3", "--stories", "5", "--partial"],
    says: "no answer, too few stories: 1 in 0.001 minutes, and it needs 3",
  },
])(
  "$name: $code",
  ({ code, args, says }) => {
    const { code: seen, output } = sim(...args);

    expect(output).toContain(says);
    expect(seen).toBe(code);
  },
  60_000,
);

test("a lenient run never says that a promise was kept", () => {
  const { code, output } = sim("--replay", calmStory, "--lenient");

  expect(code).toBe(0);
  expect(output).toContain("Diagnosis with --lenient, no verdict.");
  expect(output).not.toContain("promise was kept");
  expect(sim("--replay", calmStory).output).toContain("Every promise was kept");
});

test("a lenient run counts a story that did not end apart from a broken promise", () => {
  const troubles = [
    broken("never ended", "edit 1 of Ann is still open"),
    { tag: "timed out", seen: "the story is not over after 100001 events" },
    { tag: "crashed", seen: "the run stopped" },
  ] as const;

  expect(sayLenient(troubles, 0)).toContain("Broken promises: 1. Unfinished stories: 2.");
});

const Found = object({
  token: string(),
  replay: string(),
  trouble: object({ tag: string(), promise: string(), what: string(), seen: string() }),
});

test("a planted lost edit is caught, made small and played again from its token", () => {
  const plant = ["--break", join(breaks, "confirm-before-storing.patch")];
  const { code, output } = sim(...plant, "--stories", "500", "--json");
  const { token, trouble, replay } = parse(Found, JSON.parse(output.split("\n")[0] ?? ""));

  expect(code).toBe(20);
  expect(trouble).toMatchObject({ tag: "broken", promise: "saved-stays-saved" });
  expect(replay).toBe(
    `node lab/sim/main.ts --break lab/guard/breaks/confirm-before-storing.patch --replay ${token}`,
  );

  const again = sim(...plant, "--replay", token);

  expect(again.code).toBe(20);
  expect(again.output).toContain(trouble.seen);

  const steps = again.output.split("\n").filter((line) => /^ {2}\d+\.\d{3} s {2}/u.test(line));

  expect(parse(array(string()), steps).length).toBeLessThanOrEqual(3);
  expect(sim("--replay", token).code).toBe(0);
}, 60_000);

test("the printed command works in the folder of the run, also with a space in a name", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine sim's "));
  const patch = join(folder, "a patch.patch");

  await copyFile(join(breaks, "confirm-before-storing.patch"), patch);

  try {
    for (const from of [folder, join(import.meta.dirname, "..")]) {
      const { code, output } = simIn(from, "--break", patch, "--stories", "200", "--quick");
      const command = /^Replay: (?<command>.*)$/mu.exec(output)?.groups?.["command"] ?? "";
      const again = spawnSync("/bin/sh", ["-c", command], { cwd: from, encoding: "utf8" });

      expect(code).toBe(20);
      expect(again.status, `${command}\n${again.stderr}`).toBe(20);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);

const patchOf = (folder: string, name: string) => ["--break", join(folder, `${name}.patch`)];

const stories = (count: number) => ["--stories", String(count), "--quick"];

test.each([
  {
    name: "the judge names the promise",
    ...{
      code: 20,
      args: [...patchOf(breaks, "confirm-before-storing"), ...stories(300)],
    },
    result: {
      ...{ passed: false, promise: "saved-stays-saved" },
      expected: "a server sends only what the log holds",
      got: expect.stringMatching(/^left before it was stored: \w+ is sent entry \d+/u),
    },
  },
  {
    name: "every promise is kept",
    ...{ code: 0, args: ["--replay", calmStory] },
    result: { passed: true, promise: "saved-stays-saved" },
  },
  {
    name: "a lenient run keeps every promise",
    ...{ code: 0, args: ["--replay", calmStory, "--lenient"], result: undefined },
  },
  {
    name: "a run may miss cases",
    ...{ code: 0, args: [...stories(3), "--partial"], result: undefined },
  },
  {
    name: "the judge names another promise",
    ...{ code: 20, args: [...patchOf(breaks, "a-deleted-id-comes-back"), ...stories(300)] },
    result: undefined,
  },
  {
    name: "a case never occurred",
    ...{ code: 6, args: stories(3), result: undefined },
  },
  {
    name: "the product throws",
    ...{
      code: 3,
      args: [...patchOf(plants, "the-room-throws"), ...stories(300)],
      result: undefined,
    },
  },
])(
  "the guard gets a result only from the judge: $name",
  async ({ code, args, result }) => {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-sim-"));
    const file = join(folder, "report.json");

    vi.stubEnv("GUARD_REPORT", file);

    try {
      const seen = sim("--promise", "saved-stays-saved", ...args);
      const written = await readFile(file, "utf8").catch(() => undefined);

      expect(seen.code).toBe(code);
      expect(written === undefined ? undefined : JSON.parse(written)).toEqual(result);
    } finally {
      vi.unstubAllEnvs();
      await rm(folder, { recursive: true, force: true });
    }
  },
  60_000,
);
