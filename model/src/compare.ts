import { quiet } from "./core.ts";
import type { OpenCore } from "./core.ts";
import { failureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import type { ClientRecord } from "./messages.ts";
import { openModel } from "./model.ts";
import type { State } from "./model.ts";
import { Run } from "./run.ts";
import type { BadTurn, Op, Seen, Sent } from "./run.ts";
import { findDifference } from "./values.ts";

/** Told what the model did, and for a reading out of turn whether the core had more pages. */
export interface Watcher {
  readonly restarted: (op: Op, before: Run<ReturnType<typeof openModel>>) => void;
  readonly stepped: (op: Op, sent: Sent, before: State, seen: Seen) => void;
  readonly readOutOfTurn: (turn: BadTurn, more: boolean) => void;
  /** The core split a client over two pages. */
  readonly wentOn: (client: ClientRecord) => void;
}

export const compare = (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
  watcher?: Watcher,
): Failure | null => {
  const attempt = {};
  const model = new Run(openModel);
  let opened: Run<ReturnType<OpenCore>> | null = null;
  const core = () => (opened ??= new Run(() => open(attempt), watcher?.wentOn));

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

    if (op.tag === "read") {
      const { fault, seen } = model.readOutOfTurn(op.copy, op.turn);

      const failure = check({ ...seen, output: { ...quiet, fault } }, () => {
        const got = core().readOutOfTurn(op.copy, op.turn);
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
      const failure = check(model.restart(), () => core().restart());

      if (failure) {
        return failure;
      }
    }

    for (const sent of work.inputs) {
      const before = model.core.state();
      const expected = model.send(sent);
      watcher?.stepped(op, sent, before, expected);
      const failure = check(expected, () => core().send(sent));

      if (failure) {
        return failure;
      }
    }
  }

  return null;
};
