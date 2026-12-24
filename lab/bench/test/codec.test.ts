import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { type CodecBlock, doesCount, judgeAll, judgeCodec, limitUs } from "../time/codec-judge.ts";
import { writeCodecReport } from "../time/codec-report.ts";
import { usualBlocks } from "../time/judge.ts";
import { newRandom } from "../workloads.ts";

const root = join(import.meta.dirname, "../../..");
const coreUs = 6;

function measure({ codecUs, noise = 0.02 }: { codecUs: number; noise?: number }) {
  const random = newRandom();
  const play = (us: number) => us * (1 + (noise * random(1000)) / 1000);

  return judgeCodec(
    "move",
    Array.from({ length: usualBlocks }, (): CodecBlock => {
      const [once, twice] = [coreUs, coreUs + codecUs];

      return { once: [play(once), play(once)], twice: [play(twice), play(twice)] };
    }),
  );
}

test("a codec below the limit is under it, and one above is over it", () => {
  expect(measure({ codecUs: 2.2 }).answer).toBe("under");
  expect(measure({ codecUs: 3.8 }).answer).toBe("over");
  expect(measure({ codecUs: 2.2 }).us).toBeCloseTo(2.2, 1);
});

test("the limit itself is allowed, and nothing above it", () => {
  expect(measure({ codecUs: limitUs, noise: 0 }).answer).toBe("under");
  expect(measure({ codecUs: limitUs + 0.001, noise: 0 }).answer).toBe("over");
});

test("a restless machine cannot tell, for a fast codec and for a slow one", () => {
  expect(measure({ codecUs: 1.4, noise: 1 }).answer).toBe("cannot tell");
  expect(measure({ codecUs: 3.8, noise: 1 }).answer).toBe("cannot tell");
});

test("13 of 16 blocks must agree", () => {
  const good: CodecBlock = { once: [6, 6], twice: [8, 8] };
  const slow: CodecBlock = { once: [6, 6], twice: [10, 10] };

  const mix = (slowBlocks: number) =>
    judgeCodec(
      "move",
      Array.from({ length: usualBlocks }, (_, index) => (index < slowBlocks ? slow : good)),
    ).answer;

  expect([3, 4, 12, 13].map(mix)).toEqual(["under", "cannot tell", "cannot tell", "over"]);
});

test("the slowest kind of edit decides", () => {
  const [fast, slow] = [measure({ codecUs: 1 }), measure({ codecUs: 4 })];
  const unsure = measure({ codecUs: limitUs, noise: 0.1 });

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

  const say = (answer: "under" | undefined) =>
    writeCodecReport({
      ...{ codecs: [codec], answer, bench: "a", tookMs: 0, raw: { file: "d", digest: "e" } },
      ...{ core: side, attempt: { number: 1, earlier: [] } },
    });

  expect(say("under")).toMatch(/^\*\*Under 3 µs\.\*\*/u);
  expect(say(undefined)).toMatch(/^\*\*No answer: this machine does not count\./u);
  expect(say(undefined)).toContain(`${codec.us.toFixed(2)} µs`);
  expect(say(undefined)).not.toMatch(/under 3|within/iu);
});

const calls = (code: string): Array<string> =>
  (code.match(/\w+\.has_unknown\(\)|schema\.v1\.\w+\.(?:decode|encode|encode_into)\(/gu) ?? []).map(
    (call) => call.replace(/^(?:again|input)\./u, "input."),
  );

test("the second core does each codec call of an edit twice", () => {
  const patch = "lab/bench/time/codec-twice.patch";
  const files = ["core", "decide"].map((name) => `blood/core/${name}.blood`);
  const code = files.map((file) => readFileSync(join(root, file), "utf8")).join("\n");

  const added = readFileSync(join(root, patch), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .join("\n");

  const removed = readFileSync(join(root, patch), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("-") && !line.startsWith("---"))
    .join("\n");

  expect(() =>
    execFileSync("git", ["apply", "--check", patch], { cwd: root, stdio: "pipe" }),
  ).not.toThrow();
  expect([...calls(added)].toSorted()).toEqual([...calls(code), ...calls(removed)].toSorted());
});
