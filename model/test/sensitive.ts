import { compare } from "../src/compare.ts";
import type { OpenCore } from "../src/core.ts";
import type { Failure } from "../src/failure.ts";
import { fixedCases } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { openModel } from "../src/model.ts";
import { Random } from "../src/random.ts";
import type { Op } from "../src/run.ts";
import type { Change, Place } from "./fields.ts";
import { lossSeeds } from "./seeds.ts";
import { changeAt, parse, write } from "./tree.ts";
import type { Nodes } from "./tree.ts";

const partsOf = (name: string): ((bytes: Uint8Array) => Nodes) => {
  const known = new WeakMap<Uint8Array, Nodes>();

  return (bytes) => {
    const nodes = known.get(bytes) ?? parse(bytes, name);
    known.set(bytes, nodes);

    return nodes;
  };
};

const inputParts = partsOf("CoreInput");
const outputParts = partsOf("CoreOutput");

const lossyCore =
  ({ path }: Place, { change }: Change): OpenCore =>
  () => {
    const core = openModel();

    return { step: (input) => core.step(changedInput(input, path, change)) };
  };

const changedInput = (
  input: Uint8Array,
  path: Place["path"],
  change: Change["change"],
): Uint8Array => {
  const isRead = input[0] === 50;

  if (path.length > 0 && (isRead ? 6 : (input[0] ?? 0) >>> 3) !== path[0]) {
    return input;
  }

  try {
    return write(changeAt(inputParts(input), path, change));
  } catch {
    return input;
  }
};

interface Sequence {
  readonly name: string;
  readonly ops: ReadonlyArray<Op>;
  readonly inputs: ReadonlyArray<Uint8Array>;
  readonly outputs: ReadonlyArray<Uint8Array>;
}

const recordOf = (ops: ReadonlyArray<Op>): Pick<Sequence, "inputs" | "outputs"> => {
  const inputs = new Map<string, Uint8Array>();
  const outputs: Array<Uint8Array> = [];

  compare(() => {
    const core = openModel();

    return {
      step: (input) => {
        const output = core.step(input);
        inputs.set(Buffer.from(input).toString("latin1"), input);
        outputs.push(output);

        return output;
      },
    };
  }, ops);

  return { inputs: [...inputs.values()], outputs };
};

const largeHeads = "groups that end above position 255";
const made = new Map<string, Sequence>();

const sequenceOf = (name: string, makeOps: () => ReadonlyArray<Op>): Sequence => {
  const old = made.get(name);

  if (old) {
    return old;
  }

  const ops = makeOps();
  const sequence = { name, ops, ...recordOf(ops) };
  made.set(name, sequence);

  return sequence;
};

export interface Noticed {
  readonly by: string;
  readonly failure: Failure;
}

const sequences = function* sequences(): Generator<Sequence> {
  for (const seed of lossSeeds) {
    yield sequenceOf(`seed ${seed}`, () => generate(seed, 60));
  }

  yield sequenceOf(largeHeads, () => fixedCases[largeHeads] ?? []);
};

export const noticed = (place: Place, loss: Change): Noticed | "never" | "unseen" => {
  let isSeen = false;

  for (const { name, ops, inputs } of sequences()) {
    const isChanged = inputs.some(
      (input) => Buffer.compare(input, changedInput(input, place.path, loss.change)) !== 0,
    );

    if (!isChanged) {
      continue;
    }

    isSeen = true;
    const failure = compare(lossyCore(place, loss), ops);

    if (failure) {
      return { by: name, failure };
    }
  }

  return isSeen ? "never" : "unseen";
};

/** Changes one field in one output of a correct core. Gives null when no output has that field. */
export const withMistake = (
  { path }: Place,
  change: Change["change"],
  seed: number,
): Failure | "no failure" | null => {
  const { ops, outputs } = sequenceOf(`seed ${seed}`, () => generate(seed, 60));
  let count = 0;

  for (const output of outputs) {
    changedOnce(output, path, change, () => {
      count += 1;

      return false;
    });
  }

  if (count === 0) {
    return null;
  }

  const target = new Random(seed).between(1, count);
  count = 0;

  const failure = compare(() => {
    const core = openModel();

    return {
      step: (input) =>
        changedOnce(core.step(input), path, change, () => {
          count += 1;

          return count === target;
        }),
    };
  }, ops);

  return failure ?? "no failure";
};

const changedOnce = (
  output: Uint8Array,
  path: Place["path"],
  change: Change["change"],
  isWanted: () => boolean,
): Uint8Array => {
  let isChanged = false;

  const nodes = changeAt(outputParts(output), path, (old) => {
    const next = change(old);
    const isOther = Buffer.compare(write(next), write(old)) !== 0;

    if (!isOther || !isWanted()) {
      return old;
    }

    isChanged = true;

    return next;
  });

  return isChanged ? write(nodes) : output;
};
