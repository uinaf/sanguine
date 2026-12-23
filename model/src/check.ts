import { compare } from "./compare.ts";
import type { OpenCore } from "./core.ts";
import { Coverage } from "./coverage.ts";
import type { Failure } from "./failure.ts";
import { fixedCases } from "./fixed.ts";
import { generate } from "./generate.ts";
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
}

export type Source =
  | { readonly tag: "seed"; readonly seed: number }
  | { readonly tag: "fixed"; readonly name: string };

export interface Found extends Shrunk {
  readonly by: "model" | "invariants";
  readonly source: Source;
  /** The failure of the whole sequence, before it was made shorter. */
  readonly first: Failure;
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
  readonly found: Found | null;
}

export const check = (open: OpenCore, { seed, sequences, steps, fixed }: Plan): Result => {
  const coverage = new Coverage();

  if (sequences === 0 && !fixed) {
    throw new Error("a plan needs at least one sequence");
  }

  const run = (source: Source, makeOps: () => ReadonlyArray<Op>): Found | null => {
    coverage.startSequence();

    try {
      const ops = makeOps();

      return (
        find("model", source, ops, (some) => compare(open, some), compare(open, ops, coverage)) ??
        find("invariants", source, ops, (some) => checkInvariants(open, some))
      );
    } catch (error) {
      throw new CheckerBroken(source, error);
    }
  };

  for (let at = seed; at < seed + sequences; at += 1) {
    const found = run({ tag: "seed", seed: at }, () => generate(at, steps));

    if (found) {
      return { coverage, found };
    }
  }

  for (const [name, ops] of Object.entries(fixed ? fixedCases : {})) {
    const found = run({ tag: "fixed", name }, () => ops);

    if (found) {
      return { coverage, found };
    }
  }

  return { coverage, found: null };
};

const find = (
  by: Found["by"],
  source: Source,
  ops: ReadonlyArray<Op>,
  again: (ops: ReadonlyArray<Op>) => Failure | null,
  first: Failure | null = again(ops),
): Found | null => first && { by, source, first, ...shrink(ops, first, again) };
