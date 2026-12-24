import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { expect, test, vi } from "vite-plus/test";

import { breaks, plants, sim } from "./run.ts";

const planted = (file: string) => ["--break", file, "--stories", "200", "--quick", "--partial"];

test.each([
  {
    name: "every promise is kept",
    code: 0,
    args: ["--stories", "3", "--partial"],
    says: "Stories with trouble: 0",
  },
  {
    name: "a promise is broken",
    code: 20,
    args: planted(join(breaks, "an-unknown-answer-counts-as-saved.patch")),
    says: "Broken promise saved-stays-saved: left before it was stored",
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
    name: "there is no core",
    code: 2,
    args: ["--core", "nowhere.wasm"],
    says: "could not run: there is no core at nowhere.wasm",
  },
  {
    name: "another core is named",
    code: 0,
    args: ["--core", "blood/dist/core.wasm", "--stories", "1", "--partial"],
    says: "--core: the stories run on blood/dist/core.wasm, not on the core of the code",
  },
  {
    name: "a file is not a core",
    code: 2,
    args: ["--core", "package.json"],
    says: "could not run: package.json is not a core",
  },
  {
    name: "a token is damaged",
    code: 2,
    args: ["--replay", "sim1_nonsense"],
    says: "could not run: this token does not hold a story",
  },
  {
    name: "a patch does not fit",
    code: 2,
    args: ["--break", import.meta.filename],
    says: "could not run: git apply",
  },
  {
    name: "there is no server",
    code: 2,
    args: ["--servers", "0"],
    says: "could not run: --servers needs a whole number from 1 to 2",
  },
  {
    name: "there is no story",
    code: 2,
    args: ["--stories", "0"],
    says: "could not run: --stories needs a whole number from 1 to",
  },
  {
    name: "a promise has no such name",
    code: 2,
    args: ["--promise", "all-is-well", "--stories", "1", "--partial"],
    says: 'could not run: the judge does not know the promise "all-is-well"',
  },
  {
    name: "the product throws",
    code: 3,
    args: planted(join(plants, "the-room-throws.patch")),
    says: 'No verdict, crashed\n  Seen: server 1.2: the room "canvas" stopped, because a mistake in the room',
  },
  {
    name: "the product never comes back",
    code: 4,
    args: [...planted(join(plants, "the-room-never-ends.patch")), "--patience", "3"],
    says: "No verdict, timed out\n  Seen: one story ran longer than 3 s",
  },
  {
    name: "the command after a timeout keeps the settings",
    code: 4,
    args: [
      ...planted(join(plants, "the-room-never-ends.patch")),
      ...["--patience", "3", "--real", "--lenient"],
    ],
    says: "the-room-never-ends.patch --real --lenient --replay sim1_",
  },
  {
    name: "a server does what the rules forbid",
    code: 5,
    args: planted(join(breaks, "an-older-connection-goes-on.patch")),
    says: "No verdict, misused\n  Seen: server 1.1 still talks on line",
  },
  {
    name: "a case never occurs",
    code: 6,
    args: ["--stories", "3"],
    says: "never occurred: journal: group too large",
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

const Found = object({
  token: string(),
  replay: string(),
  trouble: object({ tag: string(), promise: string(), what: string(), seen: string() }),
});

test("a planted lost edit is caught, made small and played again from its token", () => {
  const plant = ["--break", join(breaks, "an-unknown-answer-counts-as-saved.patch")];
  const { code, output } = sim(...plant, "--stories", "500", "--json");
  const { token, trouble, replay } = parse(Found, JSON.parse(output.split("\n")[0] ?? ""));

  expect(code).toBe(20);
  expect(trouble).toMatchObject({ tag: "broken", promise: "saved-stays-saved" });
  expect(replay).toBe(
    `node lab/sim/main.ts --break lab/guard/breaks/an-unknown-answer-counts-as-saved.patch --replay ${token}`,
  );

  const again = sim(...plant, "--replay", token);

  expect(again.code).toBe(20);
  expect(again.output).toContain(trouble.seen);

  const steps = again.output.split("\n").filter((line) => /^ {2}\d+\.\d{3} s {2}/u.test(line));

  expect(parse(array(string()), steps).length).toBeLessThanOrEqual(3);
  expect(sim("--replay", token).code).toBe(0);
}, 60_000);

test.each([
  {
    name: "the judge names the promise",
    ...{
      patch: join(breaks, "an-unknown-answer-counts-as-saved.patch"),
      code: 20,
      isComplete: false,
    },
    result: {
      ...{ passed: false, promise: "saved-stays-saved" },
      expected: "a server sends only what the log holds",
      got: expect.stringMatching(/^left before it was stored: \w+ is sent entry \d+/u),
    },
  },
  {
    name: "every promise is kept",
    ...{ patch: undefined, code: 0, isComplete: false },
    result: { passed: true, promise: "saved-stays-saved" },
  },
  {
    name: "the judge names another promise",
    ...{ patch: join(breaks, "a-deleted-id-comes-back.patch"), code: 20, isComplete: false },
    result: undefined,
  },
  {
    name: "a case never occurred",
    ...{ patch: undefined, code: 6, isComplete: true },
    result: undefined,
  },
  {
    name: "the product throws",
    ...{ patch: join(plants, "the-room-throws.patch"), code: 3, isComplete: false },
    result: undefined,
  },
])(
  "the guard gets a result only from the judge: $name",
  async ({ patch, code, result, isComplete }) => {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-sim-"));
    const file = join(folder, "report.json");

    vi.stubEnv("GUARD_REPORT", file);

    try {
      const seen = sim(
        ...["--promise", "saved-stays-saved", "--stories", isComplete ? "3" : "300", "--quick"],
        ...(isComplete ? [] : ["--partial"]),
        ...(patch === undefined ? [] : ["--break", patch]),
      );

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
