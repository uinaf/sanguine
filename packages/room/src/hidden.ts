import {
  decodeEntry,
  encodeEntry,
  type EntryKind,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

import { Broken } from "./sending.ts";

function blank({ kind }: Value): Value {
  switch (kind.case) {
    case "nothing":
      return { kind };
    case "flag":
      return { kind: { case: "flag", value: false } };
    case "whole":
      return { kind: { case: "whole", value: 0 } };
    case "text":
      return { kind: { case: "text", value: "" } };
    case "data":
      return { kind: { case: "data", value: new Uint8Array() } };
    case "unknown":
      throw new Broken("a hidden object has a value that this server does not know");
  }
}

const blankIn = <Field extends { readonly value: Value }>(field: Field): Field => ({
  ...field,
  value: blank(field.value),
});

const blankObject = <Found extends { readonly fields: ReadonlyArray<{ readonly value: Value }> }>(
  object: Found,
): Found => ({ ...object, fields: object.fields.map(blankIn) });

function changeFor({ kind }: StoredChange, hidden: ReadonlySet<string>): StoredChange {
  switch (kind.case) {
    case "created": {
      const { value } = kind;

      return hidden.has(value.objectId)
        ? { kind: { case: "created", value: { ...value, fields: value.fields.map(blankIn) } } }
        : { kind };
    }

    case "fieldSet": {
      const { value } = kind;

      return hidden.has(value.objectId)
        ? {
            kind: {
              case: "fieldSet",
              value: { ...value, field: blankIn(value.field), replaced: blank(value.replaced) },
            },
          }
        : { kind };
    }

    case "deleted": {
      const { object } = kind.value;

      return hidden.has(object.id)
        ? {
            kind: {
              case: "deleted",
              value: { ...kind.value, object: blankObject(object) },
            },
          }
        : { kind };
    }

    case "unknown":
      throw new Broken("an entry has a change that this server does not know");
    default:
      return { kind };
  }
}

function kindFor(kind: EntryKind, hidden: ReadonlySet<string>): EntryKind {
  switch (kind.case) {
    case "edit": {
      const changes = kind.value.changes.map((change) => changeFor(change, hidden));

      return { case: "edit", value: { ...kind.value, changes } };
    }

    case "undo": {
      const objects = kind.value.objects.map((object) =>
        hidden.has(object.objectId)
          ? {
              ...object,
              back: object.back.map(({ value, ...rest }) => ({
                ...rest,
                ...(value && { value: blank(value) }),
              })),
            }
          : object,
      );

      const returned = kind.value.returned.map((line) =>
        hidden.has(line.object.id) ? { ...line, object: blankObject(line.object) } : line,
      );

      return { case: "undo", value: { ...kind.value, objects, returned } };
    }

    case "unknown":
      throw new Broken("an entry has a kind that this server does not know");
    default:
      return kind;
  }
}

/**
 * The entry for a reader who must not get what is in the hidden objects. It keeps its position, its
 * writers and the objects themselves, with their type and their place. Only the values of their fields
 * are blank. It throws when it cannot be sure, and then the entry must not go out.
 */
export function withoutHidden(entry: Uint8Array, hidden: ReadonlySet<string>): Uint8Array {
  const read = decodeEntry(entry);

  if (!read.ok) {
    throw new Broken(`an entry cannot be read, so it cannot be sent: ${read.refusal.reason}`);
  }

  const written = encodeEntry({ ...read.value, kind: kindFor(read.value.kind, hidden) });

  if (!written.ok) {
    throw new Broken(`an entry for readers cannot be written: ${written.refusal.field}`);
  }

  return written.bytes;
}
