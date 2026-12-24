import { mostBlocks } from "./judge.ts";
import type { Turns } from "./turns.ts";

/** Issue #23: reading and writing the messages of one edit may take this much in WebAssembly. */
export const limitUs = 3;

export type CodecAnswer = "under" | "over" | "cannot tell";

/** Microseconds for one edit. `old` is the core, and `new` does each codec call twice. */
export type CodecBlock = Turns<number>;

export type Codec = {
  name: string;
  /** The codec in the middle block, and the least and the most that a block allows. */
  us: number;
  lowest: number;
  highest: number;
  /** Blocks that stay within the limit at worst, and blocks that are over it at best. */
  within: number;
  over: number;
  blocks: number;
  answer: CodecAnswer;
};

const middle = (values: ReadonlyArray<number>): number =>
  values.toSorted((one, other) => one - other)[Math.floor(values.length / 2)] ?? Number.NaN;

/**
 * Two rounds of one build in one block should take the same time. What they differ by counts
 * against the answer, so a restless machine cannot tell.
 */
export function judgeCodec(name: string, blocks: ReadonlyArray<CodecBlock>): Codec {
  const least = blocks.map(({ old, new: twice }) => Math.min(...twice) - Math.max(...old));
  const most = blocks.map(({ old, new: twice }) => Math.max(...twice) - Math.min(...old));
  const within = most.filter((us) => us <= limitUs).length;
  const over = least.filter((us) => us > limitUs).length;
  const enough = mostBlocks(blocks.length);

  return {
    ...{ name, within, over, blocks: blocks.length },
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
