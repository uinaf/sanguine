import { answerAfter, answered } from "./changes.ts";
import { quiet } from "./core.ts";
import type { OpenCore } from "./core.ts";
import { failureOf, RuleBroken } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { newState, openModel } from "./model.ts";
import type { Copy, State } from "./model.ts";
import type { Part } from "./pages.ts";
import { Run } from "./run.ts";
import type { Held, Question } from "./host.ts";
import type {
  BadTurn,
  Begun,
  Comparison,
  Op,
  PageWatcher,
  PartTurn,
  Seen,
  Sent,
  Taken,
  Target,
} from "./run.ts";
import { itemsIn, openWith, readPart } from "./snapshot.ts";
import type { Opening } from "./snapshot.ts";
import { findDifference } from "./values.ts";
import type { NamedObject } from "./writers.ts";

/** Told what the model did, and for a reading out of turn whether the core had more pages. */
export interface Watcher extends PageWatcher {
  readonly restarted: (op: Op, before: Run<ReturnType<typeof openModel>>) => void;
  readonly stepped: (op: Op, sent: Sent, before: State, seen: Seen, after: State) => void;
  readonly readOutOfTurn: (copy: Target, turn: BadTurn, more: boolean) => void;
  /** `held` is what the host had before the answer. */
  readonly asked: (question: Question, held: Held, before: State, seen: Seen) => void;
  /** `entries` came in since the snapshot began. */
  readonly took: (turn: PartTurn, taken: Taken, entries: number) => void;
  readonly compared: (op: Extract<Op, { readonly tag: "check" }>, comparison: Comparison) => void;
}

const checkParts = (copy: Copy, { parts, more }: Taken): void => {
  let opening: Opening | null = null;
  let whole: Copy | null = null;

  for (const [at, bytes] of parts.entries()) {
    const part = readPart(bytes);
    const next: Opening | Copy | null = part && openWith(opening, part);

    if (!part || !next) {
      throw new RuleBroken(`snapshot: a part that ${part ? "fits" : "can be read"}`, "a part", at);
    }

    if (part.more !== (more || at + 1 < parts.length)) {
      throw new RuleBroken(
        "snapshot: the same more in the part and beside it",
        !part.more,
        part.more,
      );
    }

    if ("head" in next) {
      whole = next;
    } else {
      opening = next;
    }
  }

  const got = whole ? itemsIn(whole) : (opening?.items ?? []);
  const position = whole ? whole.head : (opening?.position ?? copy.head);
  const all = itemsIn(copy);
  const expected = { position: copy.head, items: whole ? all : all.slice(0, got.length) };
  const found = findDifference(expected, { position, items: got });

  if (found) {
    throw new RuleBroken(`snapshot: ${found.path}`, found.model, found.core);
  }
};

const itemOf = (part: Part): ReadonlyArray<NamedObject | string> => {
  if (part.tag === "object") {
    return [part.object];
  }

  return part.tag === "deleted" ? [part.id] : [];
};

const checkBegun = (
  begun: ReadonlyArray<Begun>,
  { watched: start, shown }: State,
  isUnsure: boolean,
): void => {
  let watched = start;

  for (const { after, answer, more } of begun) {
    if (isUnsure && after !== 0) {
      return;
    }

    const { number, whole, parts } = answerAfter(after, watched, shown.document);
    const got = [...answer.objects, ...answer.removedIds];

    if (more && got.length === parts.length) {
      throw new RuleBroken("pages.changes: more only when a part is left", false, true);
    }

    const all = parts.flatMap(itemOf);
    const expected = { number, whole, parts: more ? all.slice(0, got.length) : all };

    const found = findDifference(expected, {
      number: answer.number,
      whole: answer.whole,
      parts: got,
    });

    if (found) {
      const rule = `pages.changes: the beginning of the answer: ${found.path}`;
      throw new RuleBroken(rule, found.model, found.core);
    }

    watched = more ? watched : answered(watched, number);
  }
};

export const compare = (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
  watcher?: Watcher,
): Failure | null => {
  const attempt = {};
  const model = new Run(openModel);
  let opened: Run<ReturnType<OpenCore>> | null = null;
  let begunWith = newState.confirmed;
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
      watcher?.asked(op, held, before, expected);

      const failure = check(expected, () => core().ask(op));

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "part") {
      const { confirmed } = model.core.state();
      const expected = model.take(op.turn);

      const failure = check(expected.seen, () => {
        const got = core().take(op.turn);
        begunWith = got.isNew ? confirmed : begunWith;
        checkParts(begunWith, got);
        watcher?.took(op.turn, got, confirmed.head - begunWith.head);

        return got.seen;
      });

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "check") {
      const comparison = model.comparison(op);
      const expected = model.compare(comparison);
      watcher?.compared(op, comparison);
      const failure = check(expected, () => core().compare(comparison));

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "read") {
      const before = model.core.state();
      const { fault, seen } = model.readOutOfTurn(op.copy, op.turn, op.isLong);

      const failure = check({ ...seen, output: { ...quiet, fault } }, () => {
        const { isUnsure } = core().host;
        const got = core().readOutOfTurn(op.copy, op.turn, op.isLong);
        watcher?.readOutOfTurn(op.copy, op.turn, got.more);
        checkBegun(core().begun, before, isUnsure);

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

      const failure = check(expected, () => {
        const { isUnsure } = core().host;
        const got = core().send(sent);
        checkBegun(core().begun, before, isUnsure);

        return got;
      });

      if (failure) {
        return failure;
      }
    }
  }

  return null;
};
