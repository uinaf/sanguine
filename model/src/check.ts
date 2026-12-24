import { compare } from "./compare.ts";
import type { OpenCore } from "./core.ts";
import { Coverage } from "./coverage.ts";
import { exactSignatureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { fixedCases } from "./fixed.ts";
import { wideCases } from "./fixed-wide.ts";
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
  /** Also runs the cases that take minutes. It only compares them, and does not make them shorter. */
  readonly wide?: boolean;
}

export type Source =
  | { readonly tag: "seed"; readonly seed: number }
  | { readonly tag: "fixed" | "wide"; readonly name: string };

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

export const check = (open: OpenCore, { seed, sequences, steps, fixed, wide }: Plan): Result => {
  const coverage = new Coverage();

  if (sequences === 0 && !fixed) {
    throw new Error("a plan needs at least one sequence");
  }

  if (seed + sequences - 1 > lastSeed) {
    throw new Error(`the last seed is ${lastSeed}, because a higher one repeats another`);
  }

  const passed = { seeds: 0, fixed: 0 };

  const run = (source: Source, makeOps: () => ReadonlyArray<Op>): Found | null => {
    coverage.startSequence();

    try {
      const ops = makeOps();

      if (source.tag === "wide") {
        const first = compare(open, ops, coverage);
        const upTo = first && ops.slice(0, first.step + 1);

        return (
          upTo && {
            by: "model",
            source,
            first,
            ops: upTo,
            failure: first,
            trouble: null,
            shorter: null,
          }
        );
      }

      return (
        find("model", source, ops, (some) => compare(open, some), compare(open, ops, coverage)) ??
        find("invariants", source, ops, (some) => checkInvariants(open, some))
      );
    } catch (error) {
      throw new CheckerBroken(source, error);
    }
  };

  for (let at = 0; at < sequences; at += 1) {
    const found = run({ tag: "seed", seed: seed + at }, () => generate(seed + at, steps));

    if (found) {
      return { coverage, passed, found };
    }

    passed.seeds += 1;
  }

  for (const [name, ops] of Object.entries({
    ...(fixed && fixedCases),
    ...(wide && wideCases),
  })) {
    const found = run({ tag: name in wideCases ? "wide" : "fixed", name }, () => ops);

    if (found) {
      return { coverage, passed, found };
    }

    passed.fixed += 1;
  }

  return { coverage, passed, found: null };
};

const find = (
  by: Found["by"],
  source: Source,
  ops: ReadonlyArray<Op>,
  again: (ops: ReadonlyArray<Op>) => Failure | null,
  first: Failure | null = again(ops),
): Found | null => {
  if (!first) {
    return null;
  }

  const same = shrink(ops, first, again, { signature: exactSignatureOf });
  const other = shrink(same.ops, same.failure, again);
  const isSame = exactSignatureOf(other.failure) === exactSignatureOf(first);

  return { by, source, first, ...same, shorter: isSame ? null : other };
};
