import type { OpenCore } from "./core.ts";
import { openModel } from "./model.ts";
import type { State } from "./model.ts";
import { Run } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
import { findDifference } from "./values.ts";

export interface Failure {
  /** Index of the op that failed. */
  readonly step: number;
  readonly where: string;
  readonly expected: unknown;
  readonly got: unknown;
}

/** Told about each step of the model, never about the core. */
export interface Watcher {
  readonly restarted: (op: Op, before: Run<ReturnType<typeof openModel>>) => void;
  readonly stepped: (op: Op, sent: Sent, before: State, seen: Seen) => void;
}

export const compare = (
  open: OpenCore,
  ops: readonly Op[],
  watcher?: Watcher,
): Failure | null => {
  const model = new Run(openModel);
  let core: Run<ReturnType<OpenCore>> | null = null;

  for (const [step, op] of ops.entries()) {
    const check = (expected: Seen, got: () => Seen): Failure | null => {
      try {
        const found = findDifference(expected, got());
        return found && { step, where: found.path, expected: found.model, got: found.core };
      } catch (error) {
        return stopped(step, error);
      }
    };

    const work = model.plan(op);
    if (work.fresh) {
      watcher?.restarted(op, model);
      const failure = check(model.restart(), () => (core ??= new Run(open)).restart());
      if (failure) return failure;
    }
    for (const sent of work.inputs) {
      const before = model.core.state();
      const expected = model.send(sent);
      watcher?.stepped(op, sent, before, expected);
      const failure = check(expected, () => (core ??= new Run(open)).send(sent));
      if (failure) return failure;
    }
  }

  return null;
};

export const stopped = (step: number, error: unknown): Failure => ({
  step,
  where: "the core stopped",
  expected: "an output",
  got: error instanceof Error ? error.message : String(error),
});
