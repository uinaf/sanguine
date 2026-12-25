import type { CopyView } from "./core.ts";
import { decodeEntry } from "./messages.ts";
import type { Author, Change, Entry, From, Place, Point, Proposal } from "./messages.ts";
import { byBytes } from "./values.ts";

interface Note {
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly fields: ReadonlyMap<string, Author>;
}

type Notes = ReadonlyMap<string, Note>;

const inOrder = <T>(notes: ReadonlyMap<string, T>): ReadonlyArray<readonly [string, T]> =>
  [...notes].toSorted(([a], [b]) => byBytes(a, b));

const nobody: Author = { id: "nobody" };

/** Of an object that no entry has created. A right core stores no change of one. */
const unknown: Note = {
  place: { parentId: "nowhere", order: Uint8Array.of(0) },
  placeWriter: nobody,
  point: { x: 0, y: 0 },
  pointWriter: nobody,
  fields: new Map(),
};

const noteOf = (notes: Notes, id: string): Note => notes.get(id) ?? unknown;

const follow = (notes: Notes, { writers, kind: entry }: Entry): Notes => {
  const [author] = writers;

  if (entry.case !== "edit" || !author) {
    throw new Error("a core loaded an entry without an edit or an author");
  }

  const next = new Map(notes);

  for (const { kind } of entry.value.changes) {
    if (kind.case === "created") {
      const { objectId, place, point, fields } = kind.value;
      const written = new Map(fields.map(({ name }) => [name, author] as const));
      const writers = { placeWriter: author, pointWriter: author };
      next.set(objectId, { place, point, ...writers, fields: written });
    }

    if (kind.case === "fieldSet") {
      const { objectId, field } = kind.value;
      const note = noteOf(next, objectId);
      next.set(objectId, { ...note, fields: new Map(note.fields).set(field.name, author) });
    }

    if (kind.case === "pointSet") {
      const { objectId, point } = kind.value;
      next.set(objectId, { ...noteOf(next, objectId), point, pointWriter: author });
    }

    if (kind.case === "orderSet") {
      const { objectId, order } = kind.value;
      const note = noteOf(next, objectId);
      const place = { parentId: note.place.parentId, order };
      next.set(objectId, { ...note, place, placeWriter: author });
    }

    if (kind.case === "moved") {
      const { objectId, place, point } = kind.value;
      const writers = { placeWriter: author, pointWriter: author };
      next.set(objectId, { ...noteOf(next, objectId), place, point, ...writers });
    }

    if (kind.case === "deleted") {
      next.delete(kind.value.object.id);
    }
  }

  return next;
};

/**
 * Reads the entries alone and notes each place and point, and who wrote each property. It uses
 * nothing of `document.ts` and believes no replaced writer, so a mistake that the core and the model
 * share is seen here.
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

  /** A change that was saved although its object was in another parent than the person saw. */
  unseen(saved: ReadonlyArray<Uint8Array>, proposals: ReadonlyArray<Proposal>): Unseen | null {
    let notes = this.#notes;

    for (const bytes of saved) {
      const entry = read(bytes);
      const { kind } = entry;

      const asked = proposals.find(
        ({ edit }) =>
          kind.case === "edit" &&
          edit.clientId === kind.value.clientId &&
          edit.number === kind.value.number,
      );

      const parents = new Map([...notes].map(([id, { place }]) => [id, place.parentId]));

      for (const change of asked?.edit.changes ?? []) {
        const seen = seenIn(change);
        const parent = seen && parents.get(seen.id);

        if (seen && parent !== seen.from.parentId) {
          return { id: seen.id, from: seen.from.parentId, parent: parent ?? "nowhere" };
        }

        if (change.kind.case === "create" || change.kind.case === "move") {
          parents.set(change.kind.value.objectId, change.kind.value.place.parentId);
        }
      }

      notes = follow(notes, entry);
    }

    return null;
  }

  /** The writers after the entries of a group that is still open. */
  writers(open: ReadonlyArray<Uint8Array> = []) {
    return inOrder(after(this.#notes, open)).map(([id, { fields, ...tree }]) => ({
      id,
      ...tree,
      fields: inOrder(fields).map(([name, writer]) => ({ name, writer })),
    }));
  }
}

interface Unseen {
  readonly id: string;
  readonly from: string;
  readonly parent: string;
}

const seenIn = ({ kind }: Change): { readonly id: string; readonly from: From } | null => {
  if (
    kind.case !== "setPoint" &&
    kind.case !== "setOrder" &&
    kind.case !== "move" &&
    kind.case !== "delete"
  ) {
    return null;
  }

  const { objectId, from } = kind.value;

  return from ? { id: objectId, from } : null;
};

const after = (notes: Notes, entries: ReadonlyArray<Uint8Array>): Notes =>
  entries.reduce((sum, bytes) => follow(sum, read(bytes)), notes);

const read = (bytes: Uint8Array): Entry => {
  const entry = decodeEntry(bytes);

  if (!entry.ok) {
    throw new Error(`the log has an entry that cannot be read: ${entry.refusal.reason}`);
  }

  return entry.value;
};

export const writersIn = ({ objects }: Pick<CopyView, "objects">) =>
  objects.map(({ id, place, placeWriter, point, pointWriter, fields }) => ({
    id,
    ...{ place, placeWriter, point, pointWriter },
    fields: fields.map(({ name, writer }) => ({ name, writer })),
  }));
