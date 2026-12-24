import { expect, test } from "vite-plus/test";

import { type CodecBlock, readRounds } from "../time/codec-blocks.ts";
import { type Case, cases } from "../time/codec-cases.ts";
import {
  type Codec,
  type CodecAnswer,
  doesCount,
  judgeAll,
  judgeCodec,
  limitRule,
  limitUs,
  unsureUs,
} from "../time/codec-judge.ts";
import { writeCodecReport } from "../time/codec-report.ts";
import { usualBlocks } from "../time/judge.ts";
import { newRandom } from "../workloads.ts";

const coreUs = 10;

const editOf = (name: string): Case => {
  const [edit] = cases.filter((one) => one.name.startsWith(name));

  if (edit === undefined) {
    throw new Error(`no edit is a ${name}`);
  }

  return edit;
};

const [create, wide] = [editOf("create with 6 fields"), editOf("create with 16 fields")];
const limit = limitUs(6);

type Planted = { codecUs: number; noise?: number; edit?: Case };

function measure({ codecUs, noise = 0.02, edit = create }: Planted) {
  const random = newRandom();
  const play = (us: number) => us * (1 + (noise * random(1000)) / 1000);

  return judgeCodec({
    edit,
    blocks: Array.from({ length: usualBlocks }, (): CodecBlock => {
      const share = codecUs / coreUs;

      return { core: [play(coreUs), play(coreUs)], share: [share, share] };
    }),
  });
}

test("a codec below the limit is under it, and one above is over it", () => {
  expect(measure({ codecUs: limit - 1 }).answer).toBe("under");
  expect(measure({ codecUs: limit + 1 }).answer).toBe("over");
  expect(measure({ codecUs: 2.2 }).us).toBeCloseTo(2.2, 1);
});

test("up to 6 fields have one limit, and each further field adds to it", () => {
  const more = limitUs(7) - limit;

  expect([limitUs(0), limitUs(1)]).toEqual([limit, limit]);
  expect(more).toBeGreaterThan(0);
  expect(limitUs(16)).toBeCloseTo(limit + 10 * more);
  expect(limitRule).toMatch(new RegExp(`^${limit} µs .* up to 6 fields, and [.0-9]+ µs more`, "u"));
  expect(wide.changes(() => 0, 0)).toMatchObject([
    { kind: { value: { fields: Array.from({ length: 16 }, () => ({})) } } },
  ]);
});

test.each([create, wide])(
  "an answer needs more distance than the profile can be off: $name",
  (edit) => {
    const most = limitUs(edit.fields);
    const answerTo = (codecUs: number) => measure({ codecUs, noise: 0, edit }).answer;

    expect(answerTo(most - unsureUs - 0.001)).toBe("under");
    expect(answerTo(most - unsureUs + 0.001)).toBe("cannot tell");
    expect(answerTo(most + unsureUs - 0.001)).toBe("cannot tell");
    expect(answerTo(most + unsureUs + 0.001)).toBe("over");
  },
);

const block: CodecBlock = { core: [8, 8], share: [0.25, 0.25] };
const whole = Object.fromEntries(cases.map(({ name }) => [name, block]));
const say = (round: Record<string, CodecBlock>) => JSON.stringify(round);

test("every round must have every reading", () => {
  const good = Array.from({ length: usualBlocks }, () => say(whole));
  const { [create.name]: _, ...without } = whole;

  const bad = [
    ...[say(without), say({ ...whole, more: block }), "", "{}"],
    say({ ...whole, [create.name]: { core: [8, 0], share: [0.25, 0.25] } }),
    say({ ...whole, [create.name]: { core: [8, 8], share: [0.25, 1.1] } }),
    say(whole).replace("8", "null"),
    say(whole).replace("[8,8]", "[8]"),
  ];

  expect(readRounds(good, usualBlocks).map(({ blocks }) => blocks.length)).toEqual(
    cases.map(() => usualBlocks),
  );
  expect(() => readRounds(good.slice(1), usualBlocks)).toThrow("15 blocks came back");

  for (const round of bad) {
    expect(() => readRounds([...good.slice(1), round], usualBlocks)).toThrow("block 16 is not");
  }
});

test("a restless machine cannot tell, for a fast codec and for a slow one", () => {
  expect(measure({ codecUs: limit - 0.8, noise: 1 }).answer).toBe("cannot tell");
  expect(measure({ codecUs: limit - 0.6, noise: 1 }).answer).toBe("cannot tell");
});

test("13 of 16 blocks must agree", () => {
  const good: CodecBlock = { core: [8, 8], share: [0.25, 0.25] };
  const slow: CodecBlock = { core: [8, 8], share: [1, 1] };

  const mix = (slowBlocks: number) =>
    judgeCodec({
      edit: create,
      blocks: Array.from({ length: usualBlocks }, (_, index) => (index < slowBlocks ? slow : good)),
    }).answer;

  expect([3, 4, 12, 13].map(mix)).toEqual(["under", "cannot tell", "cannot tell", "over"]);
});

test("the slowest kind of edit decides", () => {
  const [fast, slow] = [measure({ codecUs: 1 }), measure({ codecUs: limit + 1 })];
  const unsure = measure({ codecUs: limit / 1.05, noise: 0.1 });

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
  const fast = measure({ codecUs: 1, edit: wide });
  const side = { revision: "a", core: "b", blood: "0.0.20", plant: undefined };

  const report = (answer: CodecAnswer | undefined, ...codecs: ReadonlyArray<Codec>) =>
    writeCodecReport({
      ...{
        codecs: codecs.length === 0 ? [fast] : codecs,
        answer,
        bench: "a",
        tookMs: 0,
        raw: { file: "d", digest: "e" },
      },
      ...{ core: side, attempt: { number: 1, earlier: [] } },
    });

  expect(report("under")).toMatch(/^\*\*Within the limit\.\*\*/u);
  expect(report("over", fast, measure({ codecUs: 5, edit: create }))).toMatch(
    /The edit with the least room below its limit is "create with 6 fields.*": its messages take 5\./u,
  );
  expect(report(undefined)).toMatch(/^\*\*No answer: this machine does not count\./u);
  expect(report(undefined)).toContain(`${fast.us.toFixed(3)} µs`);
  expect(report(undefined)).not.toMatch(/within the limit|over the limit/iu);
  expect(report("cannot tell")).toContain("--blocks 32");
  expect(report("cannot tell", measure({ codecUs: limit }))).toContain("More blocks do not help");
});
