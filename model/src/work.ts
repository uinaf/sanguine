import { entrySize, objectSize } from "./document.ts";
import type { Document } from "./document.ts";
import type { Edit, Entry } from "./messages.ts";
import type { Runs } from "./runs.ts";

/** Section 3 of SPEC.md: above this, a group takes no further edit. */
export const mostWork = 8 * 1024 * 1024;

const objectsOf = ({ changes, request }: Edit, runs: Runs): ReadonlySet<string> => {
  const run = request?.kind.case === "undoRun" ? runs.get(request.kind.value.run) : undefined;
  const isUndoable = run !== undefined && run.state.tag !== "undone" && !run.beyondFields;

  return new Set([
    ...changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId])),
    ...(isUndoable ? run.wrote.keys() : []),
  ]);
};

/** What the edits of one group make a core open and store. */
export class Work {
  readonly #confirmed: Document;
  readonly #opened = new Set<string>();
  sum = 0;

  constructor(confirmed: Document) {
    this.#confirmed = confirmed;
  }

  /** The work with the objects of this edit, before it is decided. */
  with(edit: Edit, runs: Runs): number {
    let { sum } = this;

    for (const id of objectsOf(edit, runs)) {
      const object = this.#confirmed.objects.get(id);

      if (object && !this.#opened.has(id)) {
        const fields = [...object.fields].map(([name, { value }]) => ({ name, value }));
        sum += objectSize({ id, type: object.type, fields });
      }
    }

    return sum;
  }

  /** `runs` are those from before the edit. */
  take(edit: Edit, runs: Runs, entry: Pick<Entry, "kind"> | undefined): void {
    this.sum = this.with(edit, runs) + (entry ? entrySize(entry) : 0);

    for (const id of objectsOf(edit, runs)) {
      this.#opened.add(id);
    }
  }
}
