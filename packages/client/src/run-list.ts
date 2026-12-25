import type { AnyCanvas, AnyNodeOf, StoredValue } from "@sanguine.build/core/define";
import { readChange, readNode } from "@sanguine.build/core/define";
import type { Author } from "@sanguine.build/proto/v1";

import type { KeptPart, Picture, Run as SavedRun } from "./client.ts";

/** Something of a run that its undo left as it was, because somebody else came later. */
export type Kept<C extends AnyCanvas> = {
  readonly node: string;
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
};

function readKept<C extends AnyCanvas>(
  canvas: C,
  part: KeptPart,
  type: string | undefined,
): Kept<C> {
  const { object, gone: last } = part;
  const gone = last && readNode(canvas, last);

  if (part.why === "deleted") {
    return { node: object, gone, why: "removed" };
  }

  const { field, value, writer: by } = part;

  const { fields } = readChange(
    canvas,
    { kind: { case: "setField", value: { objectId: object, field: { name: field, value } } } },
    type,
  );

  return { node: object, gone, why: "changed", field, by, value: fields[field] };
}

/** Gives the runs in the words of the definition. What did not change stays the same value. */
export function newRunList<C extends AnyCanvas>(canvas: C) {
  const known = new WeakMap<SavedRun, Run<C>>();
  let last: { runs: Picture["runs"]; list: ReadonlyArray<Run<C>> } = { runs: [], list: [] };

  function read(run: SavedRun, objects: Picture["objects"]): Run<C> {
    const { state, ...rest } = run;

    if (state.case !== "undone") {
      return { ...rest, state };
    }

    const kept = state.kept.map((part) =>
      readKept(canvas, part, (part.gone ?? objects.get(part.object))?.type),
    );

    return { ...rest, state: { ...state, kept } };
  }

  return ({ runs, objects }: Pick<Picture, "runs" | "objects">): ReadonlyArray<Run<C>> => {
    if (runs !== last.runs) {
      const list = runs.map((run) => {
        const seen = known.get(run) ?? read(run, objects);

        known.set(run, seen);

        return seen;
      });

      last = { runs, list };
    }

    return last.list;
  };
}
