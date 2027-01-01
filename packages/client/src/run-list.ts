import type { AnyCanvas, AnyNodeOf, NodeId, StoredValue } from "@sanguine.build/core/define";
import { readChange, readNode } from "@sanguine.build/core/define";
import type { Author } from "@sanguine.build/proto/v1";

import { type Item, type KeptPart, type Picture, type Run as SavedRun, runIn } from "./client.ts";
import { isId, noConnection, noDevice, type Refusal, savingFirst } from "./ends.ts";
import type { PagePicture } from "./page.ts";

/** Something of a run that its undo left as it was, mostly because somebody else came later. */
export type Kept<C extends AnyCanvas> = {
  /** Fits `get` with each type of the canvas, because a run can change nodes of any type. */
  readonly node: NodeId<never>;
  /**
   * What a removed node was at the end. Missing also when it does not fit the definition. For a node
   * in a parent, `x` and `y` count from where the parent is now, or from the parent itself when that
   * is removed too, because nobody keeps where it was.
   */
  readonly gone: AnyNodeOf<C> | undefined;
} & (
  | { readonly what: "node"; readonly why: "removed" }
  | {
      readonly what: "node";
      /** The run made it. Somebody held it at that moment, or somebody else had worked on it or in it. */
      readonly why: "held" | "in_use";
      /** Missing when the undo was too large to name everybody. */
      readonly by: Author | undefined;
    }
  | {
      readonly what: "field";
      readonly why: "changed" | "held" | "full";
      readonly field: string;
      /** What the undo kept. It can be another one by now. Missing when no app can write it. */
      readonly value: StoredValue | undefined;
      /** The writer at undo time. For a held field this is the run itself. */
      readonly by: Author;
    }
  | {
      readonly what: "place" | "point";
      /** `blocked` when its old place was gone or full, or when others changed one half of the move. */
      readonly why: "changed" | "held" | "blocked";
      /** Missing when the undo was too large to name everybody. */
      readonly by: Author | undefined;
    }
);

type SavedState = SavedRun["state"];

type Undone = Extract<SavedState, { case: "undone" }>;

/** One piece of work of an agent. An open one can still go on, or its agent is gone: nobody knows. */
export type Run<C extends AnyCanvas> = Omit<SavedRun, "state"> & {
  readonly state:
    | Exclude<SavedState, Undone>
    | (Omit<Undone, "kept" | "elsewhere"> & {
        readonly kept: ReadonlyArray<Kept<C>>;
        /** The nodes that came back in another place, because their own is gone, held or full. */
        readonly elsewhere: ReadonlyArray<NodeId<never>>;
      });
  /** What a person asked for on this device, until the log has it. It is still there after a reload. */
  readonly waiting: "stop" | "undo" | null;
  /** False when it has ended, and while a stop or an undo of it waits. */
  readonly canStop: boolean;
  /**
   * False when it changed nothing or is undone, while a stop or an undo of it waits, and while
   * `whyNoUndo` says why it has to wait.
   */
  readonly canUndo: boolean;
  /**
   * Why an undo of this run has to wait now, and what the person can do. Null when it can be undone,
   * when there is nothing to undo or a stop or an undo of it waits already, and for the moment after a
   * page loads in which it still looks for what closed tabs left.
   */
  readonly whyNoUndo: { readonly message: string; readonly next: string } | null;
};

const wordsOf = ({ message, next }: Refusal) => ({ message, next });

const whyNot = {
  yes: null,
  "not looked": null,
  "saving first": wordsOf(savingFirst),
  "no connection": wordsOf(noConnection),
  "no device": wordsOf(noDevice),
};

const isOnItsWay = (item: Item): boolean =>
  item.state === "waiting" || (item.state === "saved" && item.position === undefined);

function readWaiting(list: Picture["list"]): ReadonlyMap<number, "stop" | "undo"> {
  const waiting = new Map<number, "stop" | "undo">();

  for (const item of list) {
    const { work } = item;

    if ((work.kind !== "end" && work.kind !== "undo") || runIn(work) !== undefined) {
      continue;
    }

    if (isOnItsWay(item) && waiting.get(work.target) !== "undo") {
      waiting.set(work.target, work.kind === "undo" ? "undo" : "stop");
    }
  }

  return waiting;
}

function nodeOf(object: string): NodeId<never> {
  if (!isId(object)) {
    throw new RangeError("an undo names a node without an id");
  }

  return object;
}

function readKept<C extends AnyCanvas>(
  canvas: C,
  part: KeptPart,
  type: string | undefined,
  objects: Picture["objects"],
): Kept<C> {
  const node = nodeOf(part.object);
  const gone = part.gone && readNode(canvas, part.gone, objects);

  if (part.what === "object") {
    return part.why === "deleted"
      ? { node, gone, what: "node", why: "removed" }
      : {
          ...{ node, gone, what: "node" },
          ...{ why: part.why === "held" ? "held" : "in_use", by: part.writer },
        };
  }

  if (part.what !== "field") {
    return { node, gone, what: part.what, why: part.why, by: part.writer };
  }

  const { field, value, writer: by } = part;
  const why = part.why === "objectFull" ? "full" : part.why;

  const { fields } = readChange(
    canvas,
    {
      seenUpTo: 0,
      kind: { case: "setField", value: { objectId: node, field: { name: field, value } } },
    },
    type,
  );

  return { node, gone, what: "field", why, field, by, value: fields[field] };
}

/** Gives the runs in the words of the definition. What did not change stays the same value. */
export function newRunList<C extends AnyCanvas>(canvas: C) {
  const known = new WeakMap<SavedRun, Run<C>>();
  let last: ReadonlyArray<Run<C>> = [];

  function read(
    run: SavedRun,
    objects: Picture["objects"],
  ): Omit<Run<C>, "waiting" | "canStop" | "canUndo" | "whyNoUndo"> {
    const { state, ...rest } = run;

    if (state.case !== "undone") {
      return { ...rest, state };
    }

    const kept = state.kept.map((part) =>
      readKept(canvas, part, (part.gone ?? objects.get(part.object))?.type, objects),
    );

    return { ...rest, state: { ...state, kept, elsewhere: state.elsewhere.map(nodeOf) } };
  }

  return ({
    runs,
    objects,
    list,
    mayUndo = "yes",
  }: Pick<Picture, "runs" | "objects" | "list"> &
    Partial<Pick<PagePicture, "mayUndo">>): ReadonlyArray<Run<C>> => {
    const requests = readWaiting(list);

    const now = runs.map((run) => {
      const seen = known.get(run);
      const waiting = requests.get(run.number) ?? null;

      const isFree = waiting === null;

      const hasWork = isFree && run.state.case !== "undone" && run.changedObjects > 0;
      const canUndo = hasWork && mayUndo === "yes";
      const whyNoUndo = hasWork ? whyNot[mayUndo] : null;

      if (seen?.waiting === waiting && seen.canUndo === canUndo && seen.whyNoUndo === whyNoUndo) {
        return seen;
      }

      const next = {
        ...(seen ?? read(run, objects)),
        waiting,
        canStop: isFree && run.state.case === "open",
        canUndo,
        whyNoUndo,
      };

      known.set(run, next);

      return next;
    });

    if (now.length !== last.length || now.some((run, at) => run !== last[at])) {
      last = now;
    }

    return last;
  };
}
