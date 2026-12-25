import { hash } from "node:crypto";

import { openCore } from "../src/blood.ts";
import { compare } from "../src/compare.ts";
import type { OpenCore } from "../src/core.ts";
import { fixedCases } from "../src/fixed.ts";
import { placeCases } from "../src/fixed-places.ts";
import { generate } from "../src/generate.ts";
import { Random } from "../src/random.ts";
import type { Op } from "../src/run.ts";
import type { Change, Place } from "./fields.ts";
import { isWide, range, verifySeeds } from "./seeds.ts";
import { changeAt, parse, write } from "./tree.ts";
import type { Nodes } from "./tree.ts";

export type Side = "CoreInput" | "CoreOutput";

const partsOf = (side: Side, bytes: Uint8Array): Nodes | null => {
  try {
    const nodes = parse(bytes, side);

    return Buffer.compare(write(nodes), bytes) === 0 ? nodes : null;
  } catch {
    return null;
  }
};

const changed = (
  side: Side,
  bytes: Uint8Array,
  path: Place["path"],
  change: Change["change"],
): Uint8Array => {
  const isRead = bytes[0] === 50;

  if (side === "CoreInput" && path.length > 0 && (isRead ? 6 : (bytes[0] ?? 0) >>> 3) !== path[0]) {
    return bytes;
  }

  const parts = partsOf(side, bytes);

  return parts === null ? bytes : write(changeAt(parts, path, change));
};

const lossyCore =
  (side: Side, { path }: Place, { change }: Change): OpenCore =>
  () => {
    const core = openCore();

    return {
      step: (input) =>
        side === "CoreInput"
          ? core.step(changed(side, input, path, change))
          : changed(side, core.step(input), path, change),
    };
  };

interface Sequence {
  readonly ops: ReadonlyArray<Op>;
  readonly messages: Readonly<Record<Side, ReadonlyArray<Uint8Array>>>;
  readonly outputs: ReadonlyArray<Uint8Array>;
}

class Messages {
  readonly #known = new Map<string, Uint8Array>();

  keep(bytes: Uint8Array): Uint8Array {
    const key = hash("sha256", bytes);
    const known = this.#known.get(key) ?? bytes;
    this.#known.set(key, known);

    return known;
  }

  all(): ReadonlyArray<Uint8Array> {
    return [...this.#known.values()];
  }
}

const recordOf = (open: OpenCore, { name, makeOps }: Source): Sequence => {
  const ops = makeOps();
  const inputs = new Messages();
  const known = new Messages();
  const outputs: Array<Uint8Array> = [];

  const failure = compare((attempt) => {
    const core = open(attempt);

    return {
      step: (input) => {
        inputs.keep(input);
        const output = known.keep(core.step(input));
        outputs.push(output);

        return output;
      },
    };
  }, ops);

  if (failure) {
    const { step, where } = failure;

    throw new Error(`the core is wrong without any change: ${name}, step ${step + 1}, ${where}`);
  }

  return { ops, messages: { CoreInput: inputs.all(), CoreOutput: known.all() }, outputs };
};

export interface Source {
  readonly name: string;
  readonly makeOps: () => ReadonlyArray<Op>;
}

const fromCases = (cases: Readonly<Record<string, ReadonlyArray<Op>>>): ReadonlyArray<Source> =>
  Object.entries(cases).map(([name, ops]) => ({ name, makeOps: () => ops }));

const fromSeeds = (seeds: ReadonlyArray<number>): ReadonlyArray<Source> =>
  seeds.map((seed) => ({ name: `seed ${seed}`, makeOps: () => generate(seed, 60) }));

const noticing = new Set([
  "groups that end above position 255",
  "a view that no core can give in one page",
]);

const large = fromCases(fixedCases).filter(({ name }) => !(name in placeCases));

/** What `verify` compares, and nothing else. The order only saves time. The wide run takes other seeds. */
export const sources: ReadonlyArray<Source> = [
  ...fromCases(placeCases),
  ...fromSeeds(isWide ? range(1, 200) : verifySeeds),
  ...large.filter(({ name }) => noticing.has(name)),
  ...large.filter(({ name }) => !noticing.has(name)),
];

type Result = "noticed" | "missed" | "quiet" | "unseen";

export interface Trial {
  readonly name: string;
  readonly run: (sequence: Sequence) => Result;
}

interface Sweep {
  readonly takeNext: () => void;
  readonly resultOf: (name: string) => Result | undefined;
}

/**
 * Takes one source after the other for all trials that are still open, because all of them together
 * do not fit into memory. A result that is asked for too early takes the sources that it needs.
 * With a wrong core no trial proves anything, and the rest would take hours. So the first source
 * that shows it is the last one, and every later call fails with the same error.
 */
export const sweep = (
  trials: ReadonlyArray<Trial>,
  from: ReadonlyArray<Source> = sources,
  open: OpenCore = () => openCore(),
): Sweep => {
  const results = new Map<string, Result>();
  const left = [...from];
  let wrongCore: Error | null = null;

  const record = (source: Source): Sequence => {
    try {
      return recordOf(open, source);
    } catch (error) {
      wrongCore = error instanceof Error ? error : new Error(String(error));

      throw wrongCore;
    }
  };

  const isOpen = ({ name }: Trial): boolean => {
    const result = results.get(name);

    return result !== "noticed" && result !== "missed";
  };

  const takeNext = (): void => {
    if (wrongCore) {
      throw wrongCore;
    }

    const source = left.shift();
    const mine = trials.filter(isOpen);

    if (!source || mine.length === 0) {
      return;
    }

    const sequence = record(source);

    for (const trial of mine) {
      const result = trial.run(sequence);

      if (result !== "unseen" || !results.has(trial.name)) {
        results.set(trial.name, result);
      }
    }
  };

  return {
    takeNext,
    resultOf: (name) => {
      while (left.length > 0 && trials.some((trial) => trial.name === name && isOpen(trial))) {
        takeNext();
      }

      return results.get(name);
    },
  };
};

export const lossTrial = (side: Side, place: Place, loss: Change): Trial => ({
  name: `${place.name}, ${loss.name}`,
  run: ({ ops, messages }) => {
    const isChanged = messages[side].some(
      (bytes) => Buffer.compare(bytes, changed(side, bytes, place.path, loss.change)) !== 0,
    );

    if (!isChanged) {
      return "unseen";
    }

    return compare(lossyCore(side, place, loss), ops) ? "noticed" : "quiet";
  },
});

/** Changes the field in one output only, the first time that a sequence has it. */
export const mistakeTrial = ({ name, path }: Place, change: Change["change"]): Trial => ({
  name: `a mistake in ${name}`,
  run: ({ ops, outputs }) => {
    let count = 0;

    for (const output of outputs) {
      changedOnce(output, path, change, () => {
        count += 1;

        return false;
      });
    }

    if (count === 0) {
      return "unseen";
    }

    const target = new Random(count).between(1, count);
    count = 0;

    const failure = compare(() => {
      const core = openCore();

      return {
        step: (input) =>
          changedOnce(core.step(input), path, change, () => {
            count += 1;

            return count === target;
          }),
      };
    }, ops);

    return failure ? "noticed" : "missed";
  },
});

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
