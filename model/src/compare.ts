import { quiet } from "./core.ts";
import type { OpenCore } from "./core.ts";
import { openModel } from "./model.ts";
import type { State } from "./model.ts";
import { Run } from "./run.ts";
import type { BadTurn, Op, Seen, Sent } from "./run.ts";
import { findDifference } from "./values.ts";
import type { Part } from "./values.ts";

export interface Failure {
  /** Index of the op that failed. */
  readonly step: number;
  readonly where: string;
  readonly expected: Part;
  readonly got: Part;
}

/** Told what the model did, and for a reading out of turn whether the core had more pages. */
export interface Watcher {
  readonly restarted: (op: Op, before: Run<ReturnType<typeof openModel>>) => void;
  readonly stepped: (op: Op, sent: Sent, before: State, seen: Seen) => void;
  readonly readOutOfTurn: (turn: BadTurn, more: boolean) => void;
}

export const compare = (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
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
        return stopped(step, error instanceof Error ? error.message : String(error));
      }
    };

    if (op.tag === "read") {
      const { fault, seen } = model.readOutOfTurn(op.copy, op.turn);

      const failure = check({ ...seen, output: { ...quiet, fault } }, () => {
        const got = (core ??= new Run(open)).readOutOfTurn(op.copy, op.turn);
        watcher?.readOutOfTurn(op.turn, got.more);

        return { ...got.seen, output: { ...quiet, fault: got.fault } };
      });

      if (failure) {
        return failure;
      }

      continue;
    }

    const work = model.plan(op);

    if (work.fresh) {
      watcher?.restarted(op, model);
      const failure = check(model.restart(), () => (core ??= new Run(open)).restart());

      if (failure) {
        return failure;
      }
    }

    for (const sent of work.inputs) {
      const before = model.core.state();
      const expected = model.send(sent);
      watcher?.stepped(op, sent, before, expected);
      const failure = check(expected, () => (core ??= new Run(open)).send(sent));

      if (failure) {
        return failure;
      }
    }
  }

  return null;
};

export const stopped = (step: number, message: string): Failure => ({
  step,
  where: "the core stopped",
  expected: "an output",
  got: message,
});
