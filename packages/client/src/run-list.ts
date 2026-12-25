import type { AnyCanvas, AnyNodeOf, NodeId, StoredValue } from "@sanguine.build/core/define";
import { readChange, readNode } from "@sanguine.build/core/define";
import type { Author } from "@sanguine.build/proto/v1";

import { type Item, type KeptPart, type Picture, type Run as SavedRun, runIn } from "./client.ts";
import type { PagePicture } from "./page.ts";

/** Something of a run that its undo left as it was, because somebody else came later. */
export type Kept<C extends AnyCanvas> = {
  /** Fits `get` with each type of the canvas, because a run can change nodes of any type. */
  readonly node: NodeId<never>;
  /** What a removed node was at the end. Missing also when it does not fit the definition. */
  readonly gone: AnyNodeOf<C> | undefined;
} & (
  | { readonly why: "removed" }
  | {
      readonly why: "changed";
      readonly field: string;
      /** What the undo kept. It can be another one by now. Missing when no app can write it. */
      readonly value: StoredValue | undefined;
      readonly by: Author;
    }
);

type SavedState = SavedRun["state"];

type Undone = Extract<SavedState, { case: "undone" }>;

/** One piece of work of an agent. An open one can still go on, or its agent is gone: nobody knows. */
export type Run<C extends AnyCanvas> = Omit<SavedRun, "state"> & {
  readonly state:
    | Exclude<SavedState, Undone>
    | (Omit<Undone, "kept"> & { readonly kept: ReadonlyArray<Kept<C>> });
  /** What a person asked for on this device, until the log has it. It is still there after a reload. */
  readonly waiting: "stop" | "undo" | null;
  /** False when it has ended, and while a stop or an undo of it waits. */
  readonly canStop: boolean;
  /**
   * False when it changed nothing or is undone, while a stop or an undo of it waits, and while changes
   * of a closed tab have to be saved first.
   */
  readonly canUndo: boolean;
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

export const isId = (id: string): id is NodeId<never> => id !== "";

function readKept<C extends AnyCanvas>(
  canvas: C,
  part: KeptPart,
  type: string | undefined,
): Kept<C> {
  const { object, gone: last } = part;

  if (!isId(object)) {
    throw new RangeError("an undo names a node without an id");
  }

  const gone = last && readNode(canvas, last);

  if (part.why === "deleted") {
    return { node: object, gone, why: "removed" };
  }

  const { field, value, writer: by } = part;

  const { fields } = readChange(
    canvas,
    {
      seenUpTo: 0,
      kind: { case: "setField", value: { objectId: object, field: { name: field, value } } },
    },
    type,
  );

  return { node: object, gone, why: "changed", field, by, value: fields[field] };
}

/** Gives the runs in the words of the definition. What did not change stays the same value. */
export function newRunList<C extends AnyCanvas>(canvas: C) {
  const known = new WeakMap<SavedRun, Run<C>>();
  let last: ReadonlyArray<Run<C>> = [];

  function read(
    run: SavedRun,
    objects: Picture["objects"],
  ): Omit<Run<C>, "waiting" | "canStop" | "canUndo"> {
    const { state, ...rest } = run;

    if (state.case !== "undone") {
      return { ...rest, state };
    }

    const kept = state.kept.map((part) =>
      readKept(canvas, part, (part.gone ?? objects.get(part.object))?.type),
    );

    return { ...rest, state: { ...state, kept } };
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

      const canUndo =
        isFree && run.state.case !== "undone" && run.changedObjects > 0 && mayUndo === "yes";

      if (seen?.waiting === waiting && seen.canUndo === canUndo) {
        return seen;
      }

      const next = {
        ...(seen ?? read(run, objects)),
        waiting,
        canStop: isFree && run.state.case === "open",
        canUndo,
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
