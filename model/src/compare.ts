import { quiet } from "./core.ts";
import type { OpenCore } from "./core.ts";
import { failureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { openModel } from "./model.ts";
import type { State } from "./model.ts";
import { Run } from "./run.ts";
import type { Held, Question } from "./host.ts";
import type { BadTurn, Op, PageWatcher, Seen, Sent, Target } from "./run.ts";
import { findDifference } from "./values.ts";

/** Told what the model did, and for a reading out of turn whether the core had more pages. */
export interface Watcher extends PageWatcher {
  readonly restarted: (op: Op, before: Run<ReturnType<typeof openModel>>) => void;
  readonly stepped: (op: Op, sent: Sent, before: State, seen: Seen, after: State) => void;
  readonly readOutOfTurn: (copy: Target, turn: BadTurn, more: boolean) => void;
  /** `held` is what the host had before the answer. */
  readonly asked: (question: Question, held: Held, before: State, seen: Seen) => void;
}

export const compare = (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
  watcher?: Watcher,
): Failure | null => {
  const attempt = {};
  const model = new Run(openModel);
  let opened: Run<ReturnType<OpenCore>> | null = null;
  const core = () => (opened ??= new Run(() => open(attempt), watcher));

  for (const [step, op] of ops.entries()) {
    const check = (expected: Seen, got: () => Seen): Failure | null => {
      try {
        const found = findDifference(expected, got());

        return (
          found && {
            step,
            op: op.tag,
            how: "differs",
            where: found.path,
            expected: found.model,
            got: found.core,
          }
        );
      } catch (error) {
        if (error instanceof Error) {
          return failureOf(error, step, op.tag);
        }

        throw error;
      }
    };

    if (op.tag === "changes") {
      const before = model.core.state();
      const { held } = model.host;
      const expected = model.ask(op);
      model.host.check(expected.shown);
      watcher?.asked(op, held, before, expected);

      const failure = check(expected, () => core().ask(op));

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "read") {
      const { fault, seen } = model.readOutOfTurn(op.copy, op.turn, op.isLong);

      const failure = check({ ...seen, output: { ...quiet, fault } }, () => {
        const got = core().readOutOfTurn(op.copy, op.turn, op.isLong);
        watcher?.readOutOfTurn(op.copy, op.turn, got.more);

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
      const failure = check(model.restart(), () => core().restart());

      if (failure) {
        return failure;
      }
    }

    for (const sent of work.inputs) {
      const before = model.core.state();
      const expected = model.send(sent);
      watcher?.stepped(op, sent, before, expected, model.core.state());
      const failure = check(expected, () => core().send(sent));

      if (failure) {
        return failure;
      }
    }
  }

  return null;
};
