import {
  decodeEntry,
  encodeEntry,
  type EntryKind,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

const blank: Value = { kind: { case: "text", value: "" } };

function change(item: StoredChange, hidden: ReadonlySet<string>): StoredChange {
  const { kind } = item;

  if (kind.case === "unknown") {
    throw new Error("Unknown drawing change");
  }

  const id = kind.case === "deleted" ? kind.value.object.id : kind.value.objectId;

  if (!hidden.has(id)) {
    return item;
  }

  switch (kind.case) {
    case "created":
      return {
        kind: {
          case: "created",
          value: {
            ...kind.value,
            fields: kind.value.fields.map((field) => ({ ...field, value: blank })),
          },
        },
      };
    case "fieldSet":
      return {
        kind: {
          case: "fieldSet",
          value: {
            ...kind.value,
            field: { ...kind.value.field, value: blank },
            replaced:
              kind.value.replacedWriter === 0 ? { kind: { case: "nothing", value: {} } } : blank,
          },
        },
      };
    case "deleted": {
      const { object } = kind.value;

      return {
        kind: {
          case: "deleted",
          value: {
            ...kind.value,
            object: {
              ...object,
              fields: object.fields.map((field) => ({ ...field, value: blank })),
            },
          },
        },
      };
    }

    default:
      return item;
  }
}

function visible(kind: EntryKind, hidden: ReadonlySet<string>): EntryKind {
  switch (kind.case) {
    case "unknown":
      throw new Error("Unknown drawing entry");
    case "edit":
      return {
        case: "edit",
        value: { ...kind.value, changes: kind.value.changes.map((item) => change(item, hidden)) },
      };
    case "undo": {
      const objects = kind.value.objects.map((item) => {
        if (!hidden.has(item.objectId)) {
          return item;
        }

        const back = item.back.map((field) => ({
          ...field,
          replaced: blank,
          ...(field.value && { value: blank }),
        }));

        return { ...item, back };
      });

      return { case: "undo", value: { ...kind.value, objects } };
    }

    default:
      return kind;
  }
}

/** The drawing has one text field. Keep edit positions and writers even for blank strokes. */
export function publicEntry(raw: Uint8Array, hidden: ReadonlySet<string>) {
  if (!hidden.size) {
    return raw;
  }

  const entry = decodeEntry(raw);

  if (!entry.ok || entry.value.format !== 5) {
    throw new Error("Unreadable drawing entry");
  }

  const encoded = encodeEntry({ ...entry.value, kind: visible(entry.value.kind, hidden) });

  if (!encoded.ok) {
    throw new Error("Cannot encode public drawing entry");
  }

  return encoded.bytes;
}
