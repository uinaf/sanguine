import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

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
    code: 1,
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

  expect(code).toBe(1);
  expect(trouble).toMatchObject({ tag: "broken", promise: "saved-stays-saved" });
  expect(replay).toBe(
    `node lab/sim/main.ts --break lab/sim/breaks/an-unknown-answer-counts-as-saved.patch --replay ${token}`,
  );

  const again = sim(...plant, "--replay", token);

  expect(again.code).toBe(1);
  expect(again.output).toContain(trouble.seen);

  const steps = again.output.split("\n").filter((line) => /^ {2}\d+\.\d{3} s {2}/u.test(line));

  expect(parse(array(string()), steps).length).toBeLessThanOrEqual(3);
  expect(sim("--replay", token).code).toBe(0);
}, 60_000);
