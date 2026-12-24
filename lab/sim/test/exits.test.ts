import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { expect, test, vi } from "vite-plus/test";

import { breaks, guardBreaks, plants, sim } from "./run.ts";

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
    name: "there is no core",
    code: 2,
    args: ["--core", "nowhere.wasm"],
    says: "could not run: there is no core at nowhere.wasm",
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
    name: "a loop calls the journal in a wrong way",
    code: 5,
    args: planted(join(guardBreaks, "a-resend-gets-a-new-batch-id.patch")),
    says: "after one attempt, and must send the same batch again",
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
    `node lab/sim/main.ts --break lab/sim/breaks/an-unknown-answer-counts-as-saved.patch --replay ${token}`,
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
    ...{ patch: join(breaks, "an-unknown-answer-counts-as-saved.patch"), code: 20 },
    result: {
      ...{ passed: false, promise: "saved-stays-saved" },
      expected: "a server sends only what the log holds",
      got: expect.stringMatching(/^left before it was stored: \w+ is sent entry \d+/u),
    },
  },
  {
    name: "every promise is kept",
    ...{ patch: undefined, code: 0 },
    result: { passed: true, promise: "saved-stays-saved" },
  },
  {
    name: "the judge names another promise",
    ...{ patch: join(guardBreaks, "a-deleted-id-comes-back.patch"), code: 20 },
    result: undefined,
  },
  {
    name: "the product throws",
    ...{ patch: join(plants, "the-room-throws.patch"), code: 3 },
    result: undefined,
  },
])(
  "the guard gets a result only from the judge: $name",
  async ({ patch, code, result }) => {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-sim-"));
    const file = join(folder, "report.json");

    vi.stubEnv("GUARD_REPORT", file);

    try {
      const seen = sim(
        ...["--promise", "saved-stays-saved", "--stories", "300", "--quick", "--partial"],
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
