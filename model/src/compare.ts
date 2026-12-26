import { answerAfter, answered } from "./changes.ts";
import { quiet } from "./core.ts";
import type { Core, OpenCore } from "./core.ts";
import { failureOf, RuleBroken } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { newState, openModel } from "./model.ts";
import type { Copy, State } from "./model.ts";
import type { Part } from "./pages.ts";
import { needsAnother, Run } from "./run.ts";
import type { Held, Question } from "./host.ts";
import type {
  Between,
  BadTurn,
  Begun,
  Comparison,
  EndsTurn,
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
  readonly readEnds: (turn: EndsTurn, state: State) => void;
  /** `entries` came in since the snapshot began. */
  readonly took: (turn: PartTurn, taken: Taken, entries: number) => void;
  readonly compared: (op: Extract<Op, { readonly tag: "check" }>, comparison: Comparison) => void;
}

const checkParts = (copy: Copy, { parts, more }: Pick<Taken, "parts" | "more">): void => {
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

const checkBetween = (copy: Copy, expected: Between | null, got: Between): void => {
  const { part, more, verdict } = got;
  checkParts(copy, { parts: [part], more });
  const wanted = expected?.verdict ? { ...expected.verdict, more } : null;
  const found = findDifference(wanted, verdict);

  if (found) {
    throw new RuleBroken(`compared between two pages: ${found.path}`, found.model, found.core);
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

export const compare = async (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
  watcher?: Watcher,
): Promise<Failure | null> => {
  const model = new Run(openModel());
  let opened: Run<Core> | null = null;
  let begunWith = newState.confirmed;
  const core = async () => (opened ??= new Run(await open(), watcher));

  for (const [step, op] of ops.entries()) {
    const check = async (
      expected: Seen,
      got: (core: Run<Core>) => Seen | Promise<Seen>,
    ): Promise<Failure | null> => {
      try {
        const found = findDifference(expected, await got(await core()));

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

      const failure = await check(expected, (run) => run.ask(op));

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "ends") {
      const expected = model.readEndsOutOfTurn(op.turn);
      watcher?.readEnds(op.turn, model.core.state());
      const failure = await check(expected, (run) => run.readEndsOutOfTurn(op.turn));

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "part") {
      const { confirmed } = model.core.state();
      const expected = model.take(op.turn);

      const failure = await check(expected.seen, (run) => {
        const got = run.take(op.turn);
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
      const comparison = model.comparison(op, openModel());
      const expected = model.compare(comparison, openModel());
      watcher?.compared(op, comparison);

      const failure = await check(expected, async (run) =>
        run.compare(comparison, comparison.log ? await open() : undefined),
      );

      if (failure) {
        return failure;
      }

      continue;
    }

    if (op.tag === "read") {
      const before = model.core.state();
      const other = openModel();
      const { fault, between, seen } = model.readOutOfTurn(op, other);

      const failure = await check({ ...seen, output: { ...quiet, fault } }, async (run) => {
        const { isUnsure } = run.host;
        const got = run.readOutOfTurn(op, needsAnother(op) ? await open() : undefined);

        if (got.between) {
          const copy = op.turn === "compared_between" ? other.state().confirmed : before.confirmed;
          checkBetween(copy, between, got.between);
        }

        watcher?.readOutOfTurn(op.copy, op.turn, got.more);
        checkBegun(run.begun, before, isUnsure);

        return { ...got.seen, output: { ...quiet, fault: got.fault } };
      });

      if (failure) {
        return failure;
      }

      continue;
    }

    const work = model.plan(op, openModel());

    if (work.fresh) {
      watcher?.restarted(op, model);

      const failure = await check(model.restart(openModel()), async (run) =>
        run.restart(await open()),
      );

      if (failure) {
        return failure;
      }
    }

    for (const sent of work.inputs) {
      const before = model.core.state();
      const expected = model.send(sent);
      watcher?.stepped(op, sent, before, expected, model.core.state());

      const failure = await check(expected, (run) => {
        const { isUnsure } = run.host;
        const got = run.send(sent);
        checkBegun(run.begun, before, isUnsure);

        return got;
      });

      if (failure) {
        return failure;
      }
    }
  }

  return null;
};
