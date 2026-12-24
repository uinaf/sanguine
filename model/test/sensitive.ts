import { compare } from "../src/compare.ts";
import type { OpenCore } from "../src/core.ts";
import type { Failure } from "../src/failure.ts";
import { fixedCases } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { openModel } from "../src/model.ts";
import { Random } from "../src/random.ts";
import type { Op } from "../src/run.ts";
import type { Change, Place } from "./fields.ts";
import { changeAt, parse, write } from "./tree.ts";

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
    return write(changeAt(parse(input, "CoreInput"), path, change));
  } catch {
    return input;
  }
};

interface Sequence {
  readonly name: string;
  readonly ops: ReadonlyArray<Op>;
  readonly inputs: ReadonlyArray<Uint8Array>;
}

const inputsOf = (ops: ReadonlyArray<Op>): ReadonlyArray<Uint8Array> => {
  const inputs = new Map<string, Uint8Array>();

  compare(() => {
    const core = openModel();

    return {
      step: (input) => {
        inputs.set(Buffer.from(input).toString("latin1"), input);

        return core.step(input);
      },
    };
  }, ops);

  return [...inputs.values()];
};

const largeHeads = "groups that end above position 255";
const made = new Map<string, Sequence>();

const sequenceOf = (name: string, makeOps: () => ReadonlyArray<Op>): Sequence => {
  const old = made.get(name);

  if (old) {
    return old;
  }

  const ops = makeOps();
  const sequence = { name, ops, inputs: inputsOf(ops) };
  made.set(name, sequence);

  return sequence;
};

export interface Noticed {
  readonly by: string;
  readonly failure: Failure;
}

const sequences = function* sequences(seeds: number): Generator<Sequence> {
  for (let seed = 1; seed <= seeds; seed += 1) {
    yield sequenceOf(`seed ${seed}`, () => generate(seed, 60));
  }

  yield sequenceOf(largeHeads, () => fixedCases[largeHeads] ?? []);
};

export const noticed = (
  place: Place,
  loss: Change,
  seeds: number,
): Noticed | "never" | "unseen" => {
  let isSeen = false;

  for (const { name, ops, inputs } of sequences(seeds)) {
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
  const { ops } = sequenceOf(`seed ${seed}`, () => generate(seed, 60));
  let count = 0;

  const run = (target: number): Failure | null => {
    count = 0;

    return compare(() => {
      const core = openModel();

      return {
        step: (input) => {
          const output = core.step(input);

          return changedOnce(output, path, change, () => (count += 1) === target);
        },
      };
    }, ops);
  };

  run(0);

  return count === 0 ? null : (run(new Random(seed).between(1, count)) ?? "no failure");
};

const changedOnce = (
  output: Uint8Array,
  path: Place["path"],
  change: Change["change"],
  isWanted: () => boolean,
): Uint8Array => {
  let isChanged = false;

  const nodes = changeAt(parse(output, "CoreOutput"), path, (old) => {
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
