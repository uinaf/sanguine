import type { CopyView } from "./core.ts";
import { decodeEntry } from "./messages.ts";
import type { Author, Entry } from "./messages.ts";
import { byBytes } from "./values.ts";

type Notes = ReadonlyMap<string, ReadonlyMap<string, Author>>;

const inOrder = <T>(notes: ReadonlyMap<string, T>): ReadonlyArray<readonly [string, T]> =>
  [...notes].toSorted(([a], [b]) => byBytes(a, b));

const follow = (notes: Notes, { writers, kind: entry }: Entry): Notes => {
  const [author] = writers;

  if (entry.case !== "edit" || !author) {
    throw new Error("a core loaded an entry without an edit or an author");
  }

  const next = new Map(notes);

  for (const { kind } of entry.value.changes) {
    if (kind.case === "created") {
      const { objectId, fields } = kind.value;
      next.set(objectId, new Map(fields.map(({ name }) => [name, author])));
    }

    if (kind.case === "fieldSet") {
      const { objectId, field } = kind.value;
      next.set(objectId, new Map(next.get(objectId)).set(field.name, author));
    }

    if (kind.case === "deleted") {
      next.delete(kind.value.object.id);
    }
  }

  return next;
};

/**
 * Reads the entries alone and notes who wrote each field. It uses nothing of `document.ts` and
 * believes no replaced writer, so a mistake that the core and the model share is seen here.
 */
export class SecondReader {
  #notes: Notes = new Map();
  #read = 0;

  startAgain(): void {
    this.#notes = new Map();
    this.#read = 0;
  }

  follow(log: ReadonlyArray<Uint8Array>): void {
    this.#notes = after(this.#notes, log.slice(this.#read));
    this.#read = log.length;
  }

  /** The writers after the entries of a group that is still open. */
  writers(open: ReadonlyArray<Uint8Array> = []) {
    return inOrder(after(this.#notes, open)).map(([id, fields]) => ({
      id,
      fields: inOrder(fields).map(([name, writer]) => ({ name, writer })),
    }));
  }
}

const after = (notes: Notes, entries: ReadonlyArray<Uint8Array>): Notes =>
  entries.reduce((sum, bytes) => {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error(`the log has an entry that cannot be read: ${entry.refusal.reason}`);
    }

    return follow(sum, entry.value);
  }, notes);

export const writersIn = ({ objects }: Pick<CopyView, "objects">) =>
  objects.map(({ id, fields }) => ({
    id,
    fields: fields.map(({ name, writer }) => ({ name, writer })),
  }));
