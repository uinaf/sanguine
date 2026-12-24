import { show } from "./print.ts";
import type { Op } from "./run.ts";
import type { Part } from "./values.ts";

export interface Failure {
  /** Index of the op that failed. */
  readonly step: number;
  /** The kind of op, or null when the failure is about the whole sequence. */
  readonly op: Op["tag"] | null;
  /**
   * A different answer, an output that breaks a rule of the schema on its own, or no output at all.
   */
  readonly how: "differs" | "breaks a rule" | "stops";
  readonly where: string;
  readonly expected: Part;
  readonly got: Part;
}

/** The core gave no output. This says nothing about any promise of SPEC.md. */
export class CoreStopped extends Error {
  static is(error: Error): boolean {
    return error.constructor === CoreStopped;
  }
}

/** The core gave an output that no correct core gives in any state. */
export class RuleBroken extends Error {
  readonly where: string;
  readonly expected: Part;
  readonly got: Part;

  constructor(where: string, expected: Part, got: Part) {
    super(where);
    this.where = where;
    this.expected = expected;
    this.got = got;
  }

  static is(error: Error): error is RuleBroken {
    return error.constructor === RuleBroken;
  }
}

/** Every other error is a mistake in this package, so it is thrown on. */
export const failureOf = (error: Error, step: number, op: Failure["op"]): Failure => {
  if (RuleBroken.is(error)) {
    const { where, expected, got } = error;

    return { step, op, how: "breaks a rule", where, expected, got };
  }

  if (CoreStopped.is(error)) {
    const got = error.message;

    return { step, op, how: "stops", where: "no output", expected: "an output", got };
  }

  throw error;
};

/** The place in the output, for any object, answer or entry. */
export const placeOf = ({ where }: Failure): string => where.replaceAll(/\[\d+\]/g, "[]");

/** With the same values it is the same mistake as far as the output can tell. */
export const exactSignatureOf = (failure: Failure): string => {
  const { expected, got } = failure;

  return JSON.stringify([signatureOf(failure), show(expected, Infinity), show(got, Infinity)]);
};

/** The same kind of mistake at the same place. The values can differ, so it can be another one. */
export const signatureOf = (failure: Failure): string => {
  const { op, how, expected, got } = failure;
  const place = placeOf(failure);
  const isNamed = /(?:^|\.)(?:case|reason|fault)$/.test(place);
  const named = isNamed ? [String(expected), String(got)] : [];
  const message = how === "stops" ? [String(got).replaceAll(/\d+/g, "#")] : [];

  return JSON.stringify([op, how, place, ...named, ...message]);
};
