import type { Proposal } from "@sanguine.build/core";
import {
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

const format = 1;

function isEntryOf(entry: Entry, { author, edit }: Proposal): boolean {
  return (
    entry.format === format &&
    entry.clientId === edit.clientId &&
    entry.editNumber === edit.number &&
    entry.author.id === author.id &&
    isSameBytes(entry.digest, edit.digest) &&
    entry.changes.length === edit.changes.length &&
    edit.changes.every((change, index) => {
      const stored = entry.changes[index];

      return stored !== undefined && isResultOf(stored, change);
    })
  );
}

/**
 * Whether each entry has the changes of its own edit, in the order of the group. An edit without an
 * entry was refused or saved before. Replaced values and the content of a deleted object come from
 * the core alone, so nobody can compare them here.
 */
export function areOf(
  entries: ReadonlyArray<Uint8Array>,
  proposals: ReadonlyArray<Proposal>,
): boolean {
  const left = proposals.values();

  return entries.every((bytes) => {
    const entry = decodeEntry(bytes);

    return entry.ok && left.some((proposal) => isEntryOf(entry.value, proposal));
  });
}
