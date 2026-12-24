import { mostBlocks } from "./judge.ts";

/** Issue #23: reading and writing the messages of one edit may take this much in WebAssembly. */
export const limitUs = 3;

const counting = { processor: "AMD EPYC 9684X", cores: 4 };

export const machineThatCounts = `${counting.cores} cores of an ${counting.processor}`;

export const doesCount = (processors: ReadonlyArray<{ model: string }>): boolean =>
  processors.length === counting.cores &&
  processors.every(({ model }) => model.startsWith(`${counting.processor} `));

export type CodecAnswer = "under" | "over" | "cannot tell";

/** Microseconds in the core for one edit. `twice` is a core that does each codec call twice. */
export type CodecBlock = { once: [number, number]; twice: [number, number] };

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
 * Two canvases of one core in one block should take the same time. What they differ by counts
 * against the answer, so a restless machine cannot tell.
 */
export function judgeCodec(name: string, blocks: ReadonlyArray<CodecBlock>): Codec {
  const least = blocks.map(({ once, twice }) => Math.min(...twice) - Math.max(...once));
  const most = blocks.map(({ once, twice }) => Math.max(...twice) - Math.min(...once));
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
