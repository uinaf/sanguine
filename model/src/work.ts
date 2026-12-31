import { entrySize, heldSize } from "./document.ts";
import type { Document } from "./document.ts";
import type { Edit, Entry } from "./messages.ts";
import { sizeOfRun } from "./runs.ts";
import type { Run, Runs } from "./runs.ts";

/** Section 3 of SPEC.md: above this, a group takes no further edit. */
export const mostWork = 8 * 1024 * 1024;

const undoneBy = ({ request }: Edit, runs: Runs): Run | undefined => {
  const run = request?.kind.case === "undoRun" ? runs.get(request.kind.value.run) : undefined;

  return run?.state.tag === "undone" ? undefined : run;
};

const objectsOf = (edit: Edit, runs: Runs): ReadonlySet<string> =>
  new Set([
    ...edit.changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId])),
    ...(undoneBy(edit, runs)?.wrote?.keys() ?? []),
  ]);

/** What the edits of one group make a core open and store. */
export class Work {
  readonly #confirmed: Document;
  readonly #opened = new Set<string>();
  sum = 0;

  constructor(confirmed: Document) {
    this.#confirmed = confirmed;
  }

  /** The work with the objects of this edit, before it is decided. For an undo also with its entry. */
  with(edit: Edit, runs: Runs): number {
    const run = undoneBy(edit, runs);
    let sum = this.sum + (run ? sizeOfRun(run).bytes : 0);

    for (const id of objectsOf(edit, runs)) {
      const object = this.#confirmed.objects.get(id);

      if (object && !this.#opened.has(id)) {
        sum += heldSize(id, object);
      }
    }

    return sum;
  }

  /** `runs` are those from before the edit. */
  take(edit: Edit, runs: Runs, entry: Pick<Entry, "kind"> | undefined): void {
    this.sum = this.with(edit, runs) + (entry && entry.kind.case !== "undo" ? entrySize(entry) : 0);

    for (const id of objectsOf(edit, runs)) {
      this.#opened.add(id);
    }
  }
}
