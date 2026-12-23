import { compare } from "./compare.ts";
import type { Failure } from "./compare.ts";
import type { OpenCore } from "./core.ts";
import { Coverage } from "./coverage.ts";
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
}

export interface Result {
  readonly coverage: Coverage;
  readonly sequences: number;
  readonly found: Found | null;
}

export const check = (open: OpenCore, { seed, sequences, steps, fixed }: Plan): Result => {
  const coverage = new Coverage();
  let done = 0;

  const run = (source: Source, ops: ReadonlyArray<Op>): Found | null => {
    coverage.startSequence();
    done += 1;

    return (
      find("model", source, ops, (some) => compare(open, some), compare(open, ops, coverage)) ??
      find("invariants", source, ops, (some) => checkInvariants(open, some))
    );
  };

  for (let at = 0; at < sequences; at += 1) {
    const found = run({ tag: "seed", seed: seed + at }, generate(seed + at, steps));

    if (found) {
      return { coverage, sequences: done, found };
    }
  }

  for (const [name, ops] of Object.entries(fixed ? fixedCases : {})) {
    const found = run({ tag: "fixed", name }, ops);

    if (found) {
      return { coverage, sequences: done, found };
    }
  }

  return { coverage, sequences: done, found: null };
};

const find = (
  by: Found["by"],
  source: Source,
  ops: ReadonlyArray<Op>,
  again: (ops: ReadonlyArray<Op>) => Failure | null,
  first: Failure | null = again(ops),
): Found | null => first && { by, source, ...shrink(ops, first, again) };
