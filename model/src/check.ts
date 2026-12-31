import { compare } from "./compare.ts";
import type { OpenCore } from "./core.ts";
import { Coverage } from "./coverage.ts";
import { exactSignatureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { fixedCases } from "./fixed.ts";
import { generate } from "./generate.ts";
import { lastSeed } from "./random.ts";
import { checkInvariants } from "./invariants.ts";
import type { Op } from "./run.ts";
import { shrink } from "./shrink.ts";
import type { Shrunk } from "./shrink.ts";

export interface Plan {
  readonly seed: number;
  readonly sequences: number;
  readonly steps: number;
  /** Also runs the fixed cases, which are large. */
  readonly fixed: boolean;
  readonly part?: { readonly index: number; readonly total: number };
}

export type Source =
  | { readonly tag: "seed"; readonly seed: number }
  | { readonly tag: "fixed"; readonly name: string };

export const nameOf = (source: Source): string =>
  source.tag === "seed" ? `Seed ${source.seed}` : `Fixed case: ${source.name}`;

/** The shortest sequence that still gives the first failure, with the same values. */
export interface Found extends Shrunk {
  readonly by: "model" | "invariants";
  readonly source: Source;
  /** The failure of the whole sequence, before it was made shorter. */
  readonly first: Failure;
  /** An even shorter one with other values at the same place. It can be another mistake. */
  readonly shorter: Shrunk | null;
}

/** This package failed, not the core. It still says which sequence did it. */
export class CheckerBroken extends Error {
  readonly source: Source;

  constructor(source: Source, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.source = source;
  }

  static is(error: Error): error is CheckerBroken {
    return error.constructor === CheckerBroken;
  }
}

export interface Result {
  readonly coverage: Coverage;
  /** What ran to its end without a difference. */
  readonly passed: { readonly seeds: number; readonly fixed: number };
  readonly found: Found | null;
}

export const sourcesOf = ({ seed, sequences, fixed, part }: Plan): ReadonlyArray<Source> => {
  if (sequences === 0 && !fixed) {
    throw new Error("a plan needs at least one sequence");
  }

  if (seed + sequences - 1 > lastSeed) {
    throw new Error(`the last seed is ${lastSeed}, because a higher one repeats another`);
  }

  const sources = [
    ...Array.from({ length: sequences }, (_, at): Source => ({ tag: "seed", seed: seed + at })),
    ...Object.keys(fixed ? fixedCases : {}).map((name): Source => ({ tag: "fixed", name })),
  ];

  return part === undefined
    ? sources
    : sources.filter((_, at) => at % part.total === part.index - 1);
};

export const check = async (open: OpenCore, plan: Plan): Promise<Result> =>
  checkSources(open, sourcesOf(plan), plan.steps);

export const checkSources = async (
  open: OpenCore,
  sources: ReadonlyArray<Source>,
  steps: number,
): Promise<Result> => {
  const coverage = new Coverage();
  const passed = { seeds: 0, fixed: 0 };

  for (const source of sources) {
    coverage.startSequence();
    const found = await checkOne(open, source, steps, coverage);

    if (found) {
      return { coverage, passed, found };
    }

    passed[source.tag === "seed" ? "seeds" : "fixed"] += 1;
  }

  return { coverage, passed, found: null };
};

const opsOf = (source: Source, steps: number): ReadonlyArray<Op> => {
  if (source.tag === "seed") {
    return generate(source.seed, steps);
  }

  const ops = fixedCases[source.name];

  if (!ops) {
    throw new Error(`no fixed case has the name ${source.name}`);
  }

  return ops;
};

const checkOne = async (
  open: OpenCore,
  source: Source,
  steps: number,
  coverage: Coverage,
): Promise<Found | null> => {
  try {
    const ops = opsOf(source, steps);

    return (
      (await find(
        "model",
        source,
        ops,
        (some) => compare(open, some),
        await compare(open, ops, coverage),
      )) ?? (await find("invariants", source, ops, (some) => checkInvariants(open, some)))
    );
  } catch (error) {
    throw new CheckerBroken(source, error);
  }
};

const find = async (
  by: Found["by"],
  source: Source,
  ops: ReadonlyArray<Op>,
  again: (ops: ReadonlyArray<Op>) => Promise<Failure | null>,
  whole?: Failure | null,
): Promise<Found | null> => {
  const first = whole === undefined ? await again(ops) : whole;

  if (!first) {
    return null;
  }

  const same = await shrink(ops, first, again, { signature: exactSignatureOf });
  const other = await shrink(same.ops, same.failure, again);
  const isSame = exactSignatureOf(other.failure) === exactSignatureOf(first);

  return { by, source, first, ...same, shorter: isSame ? null : other };
};
