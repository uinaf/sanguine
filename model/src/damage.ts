import { encodeEntry } from "./messages.ts";
import type { Entry, StoredChange, StoredField, Value } from "./messages.ts";
import { nothing, valueOf } from "./values.ts";

/** Field 100 of the schema's messages, which no version has. */
export const strangeField = new Uint8Array([0xa0, 0x06, 0x01]);

const wholeEntry = ["no_changes", "number_twice", "format", "cut_short", "unknown_field"] as const;
const oneChange = [
  "unknown_change",
  "unknown_value",
  "replaced_value",
  "replaced_writer",
  "deleted_value",
  "deleted_writer",
  "deleted_order",
  "deleted_field_missing",
  "created_field_twice",
  "above_object_limit",
] as const;

export const damages = ["none", ...wholeEntry, ...oneChange] as const;
export type Damage = (typeof damages)[number];
type ChangeDamage = (typeof oneChange)[number];

export const damage = (entries: readonly Entry[], kind: Damage): readonly Uint8Array[] => {
  const last = entries.at(-1);
  if (!last) return [];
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
    case "format":
      return { ...entry, format: 2 };
    case "unknown_field":
      return { ...entry, unknown: strangeField };
    default: {
      const at = entry.changes.findLastIndex((change) => damageChange(change, kind) !== null);
      const changes = entry.changes.map((change, index) =>
        index === at ? (damageChange(change, kind) ?? change) : change,
      );
      return { ...entry, changes };
    }
  }
};

const damageChange = ({ kind }: StoredChange, damaged: ChangeDamage): StoredChange | null => {
  if (damaged === "unknown_change") {
    return { kind: { case: "unknown" }, unknown: strangeField };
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
      case "replaced_writer":
        return set({ replacedWriter: replacedWriter ? undefined : { id: "nobody" } });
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
    if (damaged === "above_object_limit") {
      const value = valueOf({ case: "text", value: "x".repeat(65_000) });
      const large = ["l1", "l2", "l3", "l4", "l5"].map((name) => ({ name, value }));
      return { kind: { case: "created", value: { ...kind.value, fields: large } } };
    }
    return null;
  }
  return kind.case === "deleted" ? damageDeleted(kind.value.object, damaged) : null;
};

const damageDeleted = (
  object: { readonly id: string; readonly type: string; readonly fields: readonly StoredField[] },
  damaged: ChangeDamage,
): StoredChange | null => {
  const [first, ...rest] = object.fields;
  const withFields = (fields: readonly StoredField[]): StoredChange => ({
    kind: { case: "deleted", value: { object: { ...object, fields } } },
  });
  if (!first) return null;
  switch (damaged) {
    case "deleted_value":
      return withFields([{ ...first, value: otherValue(first.value) }, ...rest]);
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

const encoded = (entry: Entry): Uint8Array => {
  const result = encodeEntry(entry);
  if (result.ok) return result.bytes;
  throw new Error(`the schema refuses this entry: ${result.refusal.reason}`);
};
