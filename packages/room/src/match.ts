import type { Proposal } from "@sanguine.build/core";
import { format } from "./format.ts";
import {
  type Author,
  type Change,
  decodeEntry,
  type Edit,
  type Entry,
  type EntryKind,
  type Field,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

const isSameBytes = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

function isSameValue({ kind: one }: Value, { kind: other }: Value): boolean {
  if (one.case === "unknown" || other.case === "unknown") {
    return false;
  }

  if (one.case === "data" && other.case === "data") {
    return isSameBytes(one.value, other.value);
  }

  return one.case === other.case && (one.case === "nothing" || one.value === other.value);
}

const isSameField = (one: Field, other: Field): boolean =>
  one.name === other.name && isSameValue(one.value, other.value);

function isResultOf({ kind: stored }: StoredChange, { kind: asked }: Change): boolean {
  if (stored.case === "created" && asked.case === "create") {
    const { objectId, type, fields } = stored.value;

    return (
      objectId === asked.value.objectId &&
      type === asked.value.type &&
      fields.length === asked.value.fields.length &&
      asked.value.fields.every((field, index) => {
        const other = fields[index];

        return other !== undefined && isSameField(field, other);
      })
    );
  }

  if (stored.case === "fieldSet" && asked.case === "setField") {
    return (
      stored.value.objectId === asked.value.objectId &&
      isSameField(stored.value.field, asked.value.field)
    );
  }

  return (
    stored.case === "deleted" &&
    asked.case === "delete" &&
    stored.value.object.id === asked.value.objectId
  );
}

type Given = { readonly savedAt: number; readonly head: number };

<<<<<<< HEAD
function isAuthor(author: Author, { sender, edit }: Proposal, position: number): boolean {
  const { id, agent } = sender;
  const run = edit.request?.kind.case === "startRun" ? position : edit.run;

  return (
    author.id === id &&
    author.agent?.personId === agent?.personId &&
    (author.agent?.run ?? 0) === run
  );
}

function isContentOf(stored: EntryKind, { changes, request }: Edit): boolean {
  if (request === undefined) {
    return (
      stored.case === "edit" &&
      stored.value.changes.length === changes.length &&
      changes.every((change, index) => {
        const other = stored.value.changes[index];

        return other !== undefined && isResultOf(other, change);
      })
    );
  }

  const { kind: asked } = request;

  if (stored.case === "runStarted" && asked.case === "startRun") {
    const { name, plannedObjects } = asked.value;

    return stored.value.name === name && stored.value.plannedObjects === plannedObjects;
  }

  if (stored.case === "runEnded" && asked.case === "endRun") {
    return stored.value.run === asked.value.run && stored.value.reason === asked.value.reason;
  }

  return stored.case === "undo" && asked.case === "undoRun" && stored.value.run === asked.value.run;
}

function isEntryOf(entry: Entry, asked: Proposal, savedAt: number, position: number): boolean {
  const { kind, writers } = entry;
  const { edit } = asked;
  const [author] = writers;

  return (
    kind.case !== "unknown" &&
    author !== undefined &&
    isAuthor(author, asked, position) &&
    entry.savedAt === savedAt &&
=======
function isEntryOf(entry: Entry, asked: Proposal, at: number): boolean {
  const { kind, writers, savedAt } = entry;
  const { author, edit } = asked;
  const [first] = writers;

  return (
    entry.format === format &&
    kind.case === "edit" &&
    first !== undefined &&
    isSameAuthor(first, author) &&
    savedAt === at &&
>>>>>>> a5ac737a562267e635219eded7f99337be68d011
    kind.value.clientId === edit.clientId &&
    kind.value.number === edit.number &&
    isSameBytes(kind.value.digest, edit.digest) &&
    isContentOf(kind, edit)
  );
}

/**
 * Whether each entry has the changes or the request, the author and the time of its own edit, in the order of the
 * group. An edit without an entry was refused or saved before. Earlier writers, replaced values and
 * the content of a deleted object come from the core alone, so nobody can compare them here. Nor can
 * they compare what an undo puts back.
 */
export function areOf(
  entries: ReadonlyArray<Uint8Array>,
  proposals: ReadonlyArray<Proposal>,
  { savedAt, head }: Given,
): boolean {
  const left = proposals.values();

  return entries.every((bytes, index) => {
    const entry = decodeEntry(bytes);

    return (
      entry.ok && left.some((asked) => isEntryOf(entry.value, asked, savedAt, head + index + 1))
    );
  });
}
