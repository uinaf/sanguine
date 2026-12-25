import type { Proposal } from "@sanguine.build/core";
import { format } from "./format.ts";
import {
  type Author,
  type Change,
  decodeEntry,
  type Entry,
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

const isSameAuthor = (one: Author, other: Author): boolean =>
  one.id === other.id &&
  one.agent?.run === other.agent?.run &&
  one.agent?.personId === other.agent?.personId;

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
    kind.value.clientId === edit.clientId &&
    kind.value.number === edit.number &&
    isSameBytes(kind.value.digest, edit.digest) &&
    kind.value.changes.length === edit.changes.length &&
    edit.changes.every((change, index) => {
      const stored = kind.value.changes[index];

      return stored !== undefined && isResultOf(stored, change);
    })
  );
}

/**
 * Whether each entry has the changes, the author and the time of its own edit, in the order of the
 * group. An edit without an entry was refused or saved before. Earlier writers, replaced values and
 * the content of a deleted object come from the core alone, so nobody can compare them here.
 */
export function areOf(
  entries: ReadonlyArray<Uint8Array>,
  proposals: ReadonlyArray<Proposal>,
  savedAt: number,
): boolean {
  const left = proposals.values();

  return entries.every((bytes) => {
    const entry = decodeEntry(bytes);

    return entry.ok && left.some((proposal) => isEntryOf(entry.value, proposal, savedAt));
  });
}
