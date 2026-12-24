import type { Measured } from "./codec-blocks.ts";
import { mostBlocks } from "./judge.ts";

/**
 * Issue #23: what reading and writing the messages of one edit may take in WebAssembly. This is the
 * only place of the rule.
 */
export const limitUs = (fields: number): number => 3 + 0.2 * Math.max(0, fields - 6);

export const limitRule =
  "3 µs for an edit with up to 6 fields, and 0.2 µs more for each further field";

const counting = { processor: "AMD EPYC 9684X", cores: 4 };

export const machineThatCounts = `${counting.cores} cores of an ${counting.processor}`;

export const doesCount = (processors: ReadonlyArray<{ model: string }>): boolean =>
  processors.length === counting.cores &&
  processors.every(({ model }) => model.startsWith(`${counting.processor} `));

export type CodecAnswer = "under" | "over" | "cannot tell";

export type Codec = {
  name: string;
  limit: number;
  /** What the method can miss. It counts against "under" and never for "over". */
  missed: number;
  /** The codec in the middle block, and the least and the most that a block allows. */
  us: number;
  lowest: number;
  highest: number;
  /** Blocks that stay within the limit at worst, with `missed` added, and blocks that are over it at best. */
  within: number;
  over: number;
  blocks: number;
  answer: CodecAnswer;
};

const middle = (values: ReadonlyArray<number>): number =>
  values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)] ?? Number.NaN;

/**
 * Two canvases of one core in one block should take the same time. What they differ by counts
 * against the answer, so a restless machine cannot tell.
 */
export function judgeCodec({ edit, blocks }: Measured): Codec {
  const least = blocks.map(({ once, twice }) => Math.min(...twice) - Math.max(...once));
  const most = blocks.map(({ once, twice }) => Math.max(...twice) - Math.min(...once));
  const [limit, missed] = [limitUs(edit.fields), edit.missedUs];
  const within = most.filter((us) => us + missed <= limit).length;
  const over = least.filter((us) => us > limit).length;
  const enough = mostBlocks(blocks.length);

  return {
    ...{ name: edit.name, limit, missed, within, over, blocks: blocks.length },
    us: middle(least.map((us, index) => (us + (most[index] ?? Number.NaN)) / 2)),
    lowest: Math.min(...least),
    highest: Math.max(...most),
    answer: within >= enough ? "under" : over >= enough ? "over" : "cannot tell",
  };
}

/** The slowest kind of edit counts. */
export function judgeAll(codecs: ReadonlyArray<Codec>): CodecAnswer {
  const has = (answer: CodecAnswer) => codecs.some((one) => one.answer === answer);

  return has("over") ? "over" : has("cannot tell") || codecs.length === 0 ? "cannot tell" : "under";
}
