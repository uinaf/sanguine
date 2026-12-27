import type { EditResult, OpenCanvas as PromiseCanvas } from "@sanguine.build/client/canvas";
import type {
  Hold,
  LiveCanvas as PromiseLiveCanvas,
  WriteResult,
} from "@sanguine.build/client/inside";
import type {
  AnyCanvas,
  Change,
  KnownChanges,
  NodeId,
  NodeOf,
  NodesIn,
  OneOrMore,
  ResultsOf,
} from "@sanguine.build/core/define";
import { Effect, Queue, type Scope, Stream } from "effect";

import { EditRefused, EditUndecided, NodeMissing, UnsavedMissing } from "./errors.ts";

/** One open canvas, in the words of its definition. */
export interface OpenCanvas<C extends AnyCanvas> {
  readonly canvas: C;
  readonly id: string;
  /** A node stays the same value until something of it changes. */
  get<N extends NodesIn<C>>(type: N, id: NodeId<N["name"]>): Effect.Effect<NodeOf<N>, NodeMissing>;
  /** The order says nothing. */
  list<N extends NodesIn<C>>(
    type: N,
    where?: (node: NodeOf<N>) => boolean,
  ): Effect.Effect<ReadonlyArray<NodeOf<N>>>;
  /** Saved nodes that do not fit the definition, so `list` and `get` do not show them. */
  leftOut(type?: NodesIn<C>): Effect.Effect<number>;
  /**
   * Shows the changes at once, and answers when the server has saved or refused them. All changes are
   * saved, or none. Each run of this effect is an edit of its own, so running it twice saves twice,
   * also with `Effect.retry` or `Effect.repeat`. Interrupting it ends only the wait: the edit is still
   * sent.
   */
  edit<const Changes extends OneOrMore<Change>>(
    changes: Changes & KnownChanges<C, Changes>,
  ): Effect.Effect<EditResult<ResultsOf<Changes>>>;
}

/** What `watch` can read, at once and without an effect. */
export type Now<C extends AnyCanvas> = Pick<
  PromiseLiveCanvas<C>,
  "get" | "list" | "leftOut" | "saveState" | "unsaved" | "runs" | "you"
>;

/** The canvas of a page. It is open until its scope closes. */
export interface LiveCanvas<C extends AnyCanvas> extends OpenCanvas<C> {
  /** All pages give the same initial creates in order. They are saved once. */
  readonly initialize: OpenCanvas<C>["edit"];
  /**
   * Ends once everything that was saved is there. Before that, an empty list says nothing. Without a
   * network it waits on.
   */
  readonly loaded: Effect.Effect<void>;
  /**
   * What `read` gives now, and again each time that it gives another value. A slow reader gets only
   * the newest one. It ends when the canvas closes.
   */
  watch<Value>(read: (now: Now<C>) => Value): Stream.Stream<Value>;
  /**
   * Stops the run of an agent for good. What it has saved before stays. Running it twice stops once.
   * Interrupting it ends only the wait. The effect keeps the history displayed when you create it.
   */
  stop(run: number): Effect.Effect<WriteResult>;
  /**
   * Puts back every field that the run changed and nobody else changed later, and stops the run. What
   * stayed is in `kept` of that run. Running it twice undoes once. After a restore, choose a run
   * again and make a new effect. A number by itself can now name another run.
   */
  undo(run: number): Effect.Effect<WriteResult>;
  /**
   * Keeps agents away from these nodes until the scope closes, while a person moves or changes them.
   * It never waits, and no edit of a person needs it. Agents still wait until the last edit before
   * that is decided. Read `isGranted` inside of `watch`.
   */
  hold(nodes: ReadonlyArray<NodeId>): Effect.Effect<Pick<Hold, "isGranted">, never, Scope.Scope>;
  /** Forgets one edit of the list of unsaved work. */
  drop(id: string): Effect.Effect<void>;
  /** Saves one edit of that list as a new one. Show its `next` first: it can be saved already. */
  sendAgain(
    id: string,
  ): Effect.Effect<
    EditResult<ReadonlyArray<{ readonly id: string; readonly type: string } | null>>,
    UnsavedMissing
  >;
}

export const toOpenCanvas = <C extends AnyCanvas>(open: PromiseCanvas<C>): OpenCanvas<C> => ({
  ...{ canvas: open.canvas, id: open.id },
  get: (type, id) =>
    Effect.suspend(() => {
      const node = open.get(type, id);

      return node === undefined
        ? Effect.fail(
            new NodeMissing({
              ...{ type: type.name, id },
              message: `The canvas shows no ${type.name} with the id ${id}.`,
            }),
          )
        : Effect.succeed(node);
    }),
  list: (type, where) => Effect.sync(() => open.list(type, where)),
  leftOut: (type) => Effect.sync(() => open.leftOut(type)),
  edit: <const Changes extends OneOrMore<Change>>(changes: Changes & KnownChanges<C, Changes>) =>
    Effect.promise(() => open.edit<Changes>(changes)),
});

/** `closed` ends when the canvas closes. */
export const toLiveCanvas = <C extends AnyCanvas>(
  live: PromiseLiveCanvas<C>,
  closed: Effect.Effect<void>,
): LiveCanvas<C> => ({
  ...toOpenCanvas(live),
  initialize: <const Changes extends OneOrMore<Change>>(
    changes: Changes & KnownChanges<C, Changes>,
  ) => Effect.promise(() => live.initialize<Changes>(changes)),
  loaded: Effect.promise(() => live.loaded),
  watch: (read) =>
    Stream.callback<void>(
      (news) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            Queue.offerUnsafe(news, undefined);

            return live.subscribe(() => {
              Queue.offerUnsafe(news, undefined);
            });
          }),
          (unsubscribe) => Effect.sync(unsubscribe),
        ).pipe(Effect.andThen(closed), Effect.andThen(Queue.end(news))),
      { bufferSize: 1, strategy: "sliding" },
    ).pipe(
      Stream.map(() => read(live)),
      Stream.changesWith(Object.is),
    ),
  stop: (run) => Effect.promise(live.stop.bind(null, run)),
  undo: (run) => Effect.promise(live.undo.bind(null, run)),
  hold: (nodes) =>
    Effect.acquireRelease(
      Effect.sync(() => live.hold(nodes)),
      ({ letGo }) => Effect.sync(letGo),
    ),
  drop: (id) => Effect.promise(() => live.drop(id)),
  sendAgain: (id) =>
    Effect.promise(async () =>
      live.unsaved().some((each) => each.id === id) ? live.sendAgain(id) : null,
    ).pipe(
      Effect.flatMap((result) =>
        result === null
          ? Effect.fail(new UnsavedMissing({ id, message: `There is no unsaved edit ${id}.` }))
          : Effect.succeed(result),
      ),
    ),
});

export type Saved<Nodes> = Extract<EditResult<Nodes>, { readonly status: "saved" }>;

/** Turns an edit that was not saved into a failure. */
export const mustSave = <Nodes, E, R>(
  edit: Effect.Effect<EditResult<Nodes>, E, R>,
): Effect.Effect<Saved<Nodes>, E | EditRefused | EditUndecided, R> =>
  Effect.flatMap(edit, (result): Effect.Effect<Saved<Nodes>, EditRefused | EditUndecided> => {
    switch (result.status) {
      case "saved": {
        return Effect.succeed(result);
      }

      case "refused": {
        const { status: _, ...why } = result;

        return Effect.fail(new EditRefused(why));
      }

      case "undecided": {
        const { id, message, next } = result;

        return Effect.fail(new EditUndecided({ id, message, next }));
      }
    }
  });
