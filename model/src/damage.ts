import { objectSize } from "./document.ts";
import { encodeEntry, maxSize } from "./messages.ts";
import type { Entry, StoredChange, StoredField, Value } from "./messages.ts";
import { nothing, valueOf } from "./values.ts";

/** Field 100 of the schema's messages, which no version has. */
export const strangeField = new Uint8Array([0xa0, 0x06, 0x01]);

const wholeEntry = [
  "no_changes",
  "number_twice",
  "format",
  "cut_short",
  "unknown_field",
  "above_entry_limit",
  "far_above_entry_limit",
] as const;

const oneChange = [
  "unknown_change",
  "unknown_inner_field",
  "unknown_value",
  "replaced_value",
  "replaced_content",
  "replaced_writer_added",
  "replaced_writer_missing",
  "replaced_writer_other",
  "deleted_type",
  "deleted_value",
  "deleted_content",
  "deleted_writer",
  "deleted_order",
  "deleted_field_missing",
  "created_field_twice",
  "above_object_limit",
] as const;

export const lateDamages = [
  "last_field_content",
  "last_field_renamed",
  "last_field_added",
] as const;

/** The generator takes only these, so its seeds keep their sequences. */
export const generatedDamages = ["none", ...wholeEntry, ...oneChange] as const;

export const damages = [...generatedDamages, ...lateDamages, "created_deleted_id"] as const;

export type Damage = (typeof damages)[number];

type ChangeDamage = (typeof oneChange | typeof lateDamages)[number];

export const damage = (entries: ReadonlyArray<Entry>, kind: Damage): ReadonlyArray<Uint8Array> => {
  const last = entries.at(-1);

  if (!last) {
    return [];
  }

  const before = entries.slice(0, -1);
  const bytes = encoded(damageEntry(last, before.at(-1), kind));

  return [...before.map(encoded), kind === "cut_short" ? bytes.slice(0, -1) : bytes];
};

const damageEntry = (entry: Entry, before: Entry | undefined, kind: Damage): Entry => {
  switch (kind) {
    case "none":
    case "cut_short":
      return entry;
    case "no_changes":
      return { ...entry, changes: [] };
    case "number_twice":
      return before
        ? { ...entry, clientId: before.clientId, editNumber: before.editNumber }
        : entry;
    case "created_deleted_id":
      return createDeleted(entry, before);
    case "format":
      return { ...entry, format: 2 };
    case "unknown_field":
      return { ...entry, unknown: strangeField };
    case "above_entry_limit":
      return { ...entry, changes: createsAboveTheLimit() };
    case "far_above_entry_limit":
      return { ...entry, changes: [...createsAboveTheLimit(), createOf("n5", 2000)] };
    default: {
      const at = entry.changes.findLastIndex((change) => damageChange(change, kind) !== null);

      const changes = entry.changes.map((change, index) =>
        index === at ? (damageChange(change, kind) ?? change) : change,
      );

      return { ...entry, changes };
    }
  }
};

const createDeleted = (entry: Entry, before: Entry | undefined): Entry => {
  const [objectId] = (before?.changes ?? []).flatMap(({ kind }) =>
    kind.case === "deleted" ? [kind.value.object.id] : [],
  );

  const changes = entry.changes.map((change): StoredChange => {
    const { kind } = change;

    return kind.case === "created" && objectId !== undefined
      ? { kind: { case: "created", value: { ...kind.value, objectId } } }
      : change;
  });

  return { ...entry, changes };
};

const damageChange = ({ kind }: StoredChange, damaged: ChangeDamage): StoredChange | null => {
  if (damaged === "unknown_change") {
    return { kind: { case: "unknown" }, unknown: strangeField };
  }

  if (damaged === "unknown_inner_field") {
    return withUnknownInside(kind);
  }

  if (kind.case === "fieldSet") {
    const set = (value: Partial<typeof kind.value>): StoredChange => ({
      kind: { case: "fieldSet", value: { ...kind.value, ...value } },
    });

    const { field, replaced, replacedWriter } = kind.value;

    switch (damaged) {
      case "unknown_value":
        return set({ field: { ...field, value: unknownValue } });
      case "replaced_value":
        return set({ replaced: otherValue(replaced) });
      case "replaced_content": {
        const other = otherContent(replaced);

        return other && set({ replaced: other });
      }

      case "replaced_writer_added":
        return replacedWriter ? null : set({ replacedWriter: { id: "nobody" } });
      case "replaced_writer_missing":
        return replacedWriter ? set({ replacedWriter: undefined }) : null;
      case "replaced_writer_other":
        return replacedWriter ? set({ replacedWriter: { id: "nobody" } }) : null;
      default:
        return null;
    }
  }

  if (kind.case === "created") {
    const { fields } = kind.value;
    const [first] = fields;

    if (damaged === "created_field_twice" && first) {
      return { kind: { case: "created", value: { ...kind.value, fields: [...fields, first] } } };
    }

    return damaged === "above_object_limit"
      ? createOf(kind.value.objectId, maxSize.canvasObject + 1)
      : null;
  }

  return kind.case === "deleted" ? damageDeleted(kind.value.object, damaged) : null;
};

const createOf = (objectId: string, size: number): StoredChange => {
  const names = ["l1", "l2", "l3", "l4"];
  const empty = names.map((name) => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type: "t", fields: empty });
  const share = Math.floor(left / names.length);

  const fields = names.map((name, at) => {
    const length = at === 0 ? left - share * (names.length - 1) : share;

    return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
  });

  return { kind: { case: "created", value: { objectId, type: "t", fields } } };
};

const createsAboveTheLimit = (): ReadonlyArray<StoredChange> => {
  const { canvasObject, entry } = maxSize;
  const last = entry + 1 - 1024 - 3 * canvasObject;

  return [...["n1", "n2", "n3"].map((id) => createOf(id, canvasObject)), createOf("n4", last)];
};

const withUnknownInside = (kind: StoredChange["kind"]): StoredChange | null => {
  const unknown = strangeField;

  const inside = <T extends { readonly value: Value }>(field: T): T => {
    const inner = field.value.kind;

    const deep =
      inner.case === "nothing" ? ({ case: "nothing", value: { unknown } } as const) : inner;

    return { ...field, value: { kind: deep, unknown }, unknown };
  };

  switch (kind.case) {
    case "created": {
      const fields = kind.value.fields.map(inside);

      return { kind: { case: "created", value: { ...kind.value, fields, unknown } }, unknown };
    }

    case "fieldSet": {
      const field = inside(kind.value.field);

      return { kind: { case: "fieldSet", value: { ...kind.value, field, unknown } }, unknown };
    }

    case "deleted": {
      const { object } = kind.value;

      const fields = object.fields.map((field) => ({
        ...inside(field),
        writer: { ...field.writer, unknown },
      }));

      const value = { object: { ...object, fields, unknown }, unknown };

      return { kind: { case: "deleted", value }, unknown };
    }

    case "unknown":
      return null;
  }
};

const damageDeleted = (
  object: {
    readonly id: string;
    readonly type: string;
    readonly fields: ReadonlyArray<StoredField>;
  },
  damaged: ChangeDamage,
): StoredChange | null => {
  const [first, ...rest] = object.fields;
  const last = object.fields.at(-1);

  if (damaged === "deleted_type") {
    const other = { ...object, type: object.type === "t" ? "T" : "t" };

    return { kind: { case: "deleted", value: { object: other } } };
  }

  const withFields = (fields: ReadonlyArray<StoredField>): StoredChange => ({
    kind: { case: "deleted", value: { object: { ...object, fields } } },
  });

  if (!first || !last) {
    return null;
  }

  switch (damaged) {
    case "last_field_renamed":
      return withFields(object.fields.with(-1, { ...last, name: `${last.name}~` }));
    case "last_field_added":
      return withFields([...object.fields, { ...last, name: `${last.name}~` }]);
    case "last_field_content": {
      const other = otherContent(last.value);

      return other && withFields(object.fields.with(-1, { ...last, value: other }));
    }

    case "deleted_value":
      return withFields([{ ...first, value: otherValue(first.value) }, ...rest]);
    case "deleted_content": {
      const other = otherContent(first.value);

      return other && withFields([{ ...first, value: other }, ...rest]);
    }

    case "deleted_writer":
      return withFields([{ ...first, writer: { id: "nobody" } }, ...rest]);
    case "deleted_order":
      return rest.length > 0 ? withFields(object.fields.toReversed()) : null;
    case "deleted_field_missing":
      return withFields(rest);
    default:
      return null;
  }
};

export const unknownValue: Value = { kind: { case: "unknown" }, unknown: strangeField };

const otherValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? valueOf({ case: "flag", value: false }) : nothing;

const otherContent = ({ kind }: Value): Value | null => {
  switch (kind.case) {
    case "flag":
      return valueOf({ case: "flag", value: !kind.value });
    case "whole":
      return valueOf({ case: "whole", value: kind.value === 0 ? 1 : 0 });
    case "text":
      return valueOf({ case: "text", value: kind.value === "" ? "a" : "" });
    case "data":
      return valueOf({ case: "data", value: new Uint8Array(kind.value.length === 0 ? 1 : 0) });
    case "nothing":
    case "unknown":
      return null;
  }
};

const encoded = (entry: Entry): Uint8Array => {
  const result = encodeEntry(entry);

  if (result.ok) {
    return result.bytes;
  }

  throw new Error(`the schema refuses this entry: ${result.refusal.reason}`);
};
