import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { type CodecBlock, readRounds, requireTwoCores } from "../time/codec-blocks.ts";
import { type Case, cases } from "../time/codec-cases.ts";
import { doesCount, judgeAll, judgeCodec, limitUs } from "../time/codec-judge.ts";
import { writeCodecReport } from "../time/codec-report.ts";
import { usualBlocks } from "../time/judge.ts";
import { newRandom } from "../workloads.ts";

const root = join(import.meta.dirname, "../../..");
const coreUs = 6;

const editOf = (name: string): Case => {
  const [edit] = cases.filter((one) => one.name.startsWith(name));

  if (edit === undefined) {
    throw new Error(`no edit is a ${name}`);
  }

  return edit;
};

const [create, wide] = [editOf("create with 6 fields"), editOf("create with 16 fields")];
const move = editOf("move");
const limit = limitUs(6);

type Planted = { codecUs: number; noise?: number; edit?: Case };

function measure({ codecUs, noise = 0.02, edit = create }: Planted) {
  const random = newRandom();
  const play = (us: number) => us * (1 + (noise * random(1000)) / 1000);

  return judgeCodec({
    edit,
    blocks: Array.from({ length: usualBlocks }, (): CodecBlock => {
      const [once, twice] = [coreUs, coreUs + codecUs];

      return { once: [play(once), play(once)], twice: [play(twice), play(twice)] };
    }),
  });
}

test("a codec below the limit is under it, and one above is over it", () => {
  expect(measure({ codecUs: 2.2 }).answer).toBe("under");
  expect(measure({ codecUs: 3.8 }).answer).toBe("over");
  expect(measure({ codecUs: 2.2 }).us).toBeCloseTo(2.2, 1);
});

test("up to 6 fields have one limit, and each further field adds to it", () => {
  expect([0, 1, 6, 7, 16].map((fields) => limitUs(fields).toFixed(3))).toEqual([
    ...["3.000", "3.000", "3.000", "3.200", "5.000"],
  ]);
  expect(wide.changes(() => 0, 0)).toMatchObject([
    { kind: { value: { fields: Array.from({ length: 16 }, () => ({})) } } },
  ]);
});

const largeCreate = editOf("create with 6 fields, 10000");

test.each([create, largeCreate, wide, move])(
  "the limit holds with what the method can miss: $name",
  (edit) => {
    const [most, missed] = [limitUs(edit.fields), edit.missedUs];
    const answerTo = (codecUs: number) => measure({ codecUs, noise: 0, edit }).answer;

    expect(answerTo(most - missed - 0.001)).toBe("under");
    expect(answerTo(most - missed + 0.001)).toBe("cannot tell");
    expect(answerTo(most)).toBe("cannot tell");
    expect(answerTo(most + 0.001)).toBe("over");
  },
);

const block: CodecBlock = { once: [6, 6], twice: [8, 8] };
const whole = Object.fromEntries(cases.map(({ name }) => [name, block]));
const say = (round: Record<string, CodecBlock>) => JSON.stringify(round);

test("every round must have every reading", () => {
  const good = Array.from({ length: usualBlocks }, () => say(whole));
  const { [create.name]: _, ...without } = whole;

  const bad = [
    ...[say(without), say({ ...whole, more: block }), "", "{}"],
    say({ ...whole, [create.name]: { once: [6, 0], twice: [8, 8] } }),
    say(whole).replace("8", "null"),
    say(whole).replace("[6,6]", "[6]"),
  ];

  expect(readRounds(good, usualBlocks).map(({ blocks }) => blocks.length)).toEqual(
    cases.map(() => usualBlocks),
  );
  expect(() => readRounds(good.slice(1), usualBlocks)).toThrow("15 blocks came back");

  for (const round of bad) {
    expect(() => readRounds([...good.slice(1), round], usualBlocks)).toThrow("block 16 is not");
  }
});

test("two equal cores are refused", () => {
  expect(() => requireTwoCores("a", "a")).toThrow("nothing to compare");
  expect(() => requireTwoCores("a", "b")).not.toThrow();
});

test("a restless machine cannot tell, for a fast codec and for a slow one", () => {
  expect(measure({ codecUs: 1.4, noise: 1 }).answer).toBe("cannot tell");
  expect(measure({ codecUs: 3.8, noise: 1 }).answer).toBe("cannot tell");
});

test("13 of 16 blocks must agree", () => {
  const good: CodecBlock = { once: [6, 6], twice: [8, 8] };
  const slow: CodecBlock = { once: [6, 6], twice: [10, 10] };

  const mix = (slowBlocks: number) =>
    judgeCodec({
      edit: create,
      blocks: Array.from({ length: usualBlocks }, (_, index) => (index < slowBlocks ? slow : good)),
    }).answer;

  expect([3, 4, 12, 13].map(mix)).toEqual(["under", "cannot tell", "cannot tell", "over"]);
});

test("the slowest kind of edit decides", () => {
  const [fast, slow] = [measure({ codecUs: 1 }), measure({ codecUs: 4 })];
  const unsure = measure({ codecUs: limit, noise: 0.1 });

  expect(judgeAll([fast, fast])).toBe("under");
  expect(judgeAll([fast, unsure])).toBe("cannot tell");
  expect(judgeAll([fast, unsure, slow])).toBe("over");
  expect(judgeAll([])).toBe("cannot tell");
});

const four = (model: string) => Array.from({ length: 4 }, () => ({ model }));

test("only four cores of the slower machine count", () => {
  const slower = four("AMD EPYC 9684X 96-Core Processor");

  expect(doesCount(slower)).toBe(true);
  expect(doesCount([...slower, ...slower])).toBe(false);
  expect(doesCount(four("AMD EPYC 9965 192-Core Processor"))).toBe(false);
  expect(doesCount([])).toBe(false);
});

test("a machine that does not count gives times and no answer", () => {
  const codec = measure({ codecUs: 1 });
  const side = { revision: "a", core: "b", blood: "0.0.20", plant: undefined };

  const report = (answer: "under" | undefined) =>
    writeCodecReport({
      ...{ codecs: [codec], answer, bench: "a", tookMs: 0, raw: { file: "d", digest: "e" } },
      ...{ core: side, attempt: { number: 1, earlier: [] } },
    });

  expect(report("under")).toMatch(/^\*\*Within the limit\.\*\*/u);
  expect(report(undefined)).toMatch(/^\*\*No answer: this machine does not count\./u);
  expect(report(undefined)).toContain(`${codec.us.toFixed(3)} µs`);
  expect(report(undefined)).not.toMatch(/within|over/iu);
});

test("the second core knows every codec call of the core, and its patch fits", () => {
  const patch = "lab/bench/time/codec-twice.patch";

  const code = ["core", "decide", "document", "load", "state", "view"]
    .map((name) => readFileSync(join(root, `blood/core/${name}.blood`), "utf8"))
    .join("\n");

  expect(code.match(/\w+\.has_unknown\(\)|\w+\.(?:decode|encode)\w*\(/gu)?.toSorted()).toEqual([
    ...["CoreInput.decode(", "CoreOutput.encode(", "Entry.decode(", "Entry.encode("],
    ...["edit.has_unknown()", "input.has_unknown()"],
  ]);
  expect(() =>
    execFileSync("git", ["apply", "--check", patch], { cwd: root, stdio: "pipe" }),
  ).not.toThrow();
});
