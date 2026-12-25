import { objectSize } from "./document.ts";
import { encodeEntry, maxSize } from "./messages.ts";
import type { Author, Deleted, Entry, StoredChange, StoredField, Value } from "./messages.ts";
import { damageTree, isTreeDamage, treeDamages } from "./damage-tree.ts";
import { atTop } from "./placing.ts";
import { badFrames, entryWith, isBadFrame, isWriter0, withWriter0, writers0 } from "./raw.ts";
import type { BadFrame, Writer0 } from "./raw.ts";
import { nothing, valueOf } from "./values.ts";
import { renumber } from "./writers.ts";

/** Field 100 of the schema's messages, which no version has. */
export const strangeField = new Uint8Array([0xa0, 0x06, 0x01]);

const wholeEntry = [
  "no_changes",
  "number_twice",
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

/** What is only wrong in the frame around the changes, or in the list of writers. */
export const frameDamages = [
  "format_2",
  "format_4",
  "unknown_entry",
  "author_other",
  "author_twice",
  "no_writers",
  "writer_unused",
  "writer_missing",
  "writer_twice",
  "writers_swapped",
  "replaced_writer_listed",
  "deleted_writer_listed",
  "writer_other_run",
  "writer_other_person",
  ...badFrames,
] as const;

export const lateDamages = [
  "last_field_content",
  "last_field_renamed",
  "last_field_added",
] as const;

/** The generator takes only these and the ones of the frame. */
export const generatedDamages = ["none", ...wholeEntry, ...oneChange] as const;

export const damages = [
  ...generatedDamages,
  ...frameDamages,
  ...treeDamages,
  ...writers0,
  ...lateDamages,
  "created_deleted_id",
] as const;

export type Damage = (typeof damages)[number];

type ChangeDamage = (typeof oneChange | typeof lateDamages)[number];

type FrameDamage = Exclude<(typeof frameDamages)[number], BadFrame>;

export const damage = (entries: ReadonlyArray<Entry>, kind: Damage): ReadonlyArray<Uint8Array> => {
  const last = entries.at(-1);

  if (!last) {
    return [];
  }

  const before = entries.slice(0, -1);

  const bytes = damagedBytes(last, before.at(-1), kind);

  return [...before.map(encoded), kind === "cut_short" ? bytes.slice(0, -1) : bytes];
};

const damagedBytes = (entry: Entry, before: Entry | undefined, kind: Damage): Uint8Array => {
  if (isBadFrame(kind)) {
    return entryWith(encoded(entry), kind);
  }

  return isWriter0(kind)
    ? withWriter0(encoded(entry), kind)
    : encoded(damageEntry(entry, before, kind));
};

const nobody: Author = { id: "nobody" };

export const changesIn = ({ kind }: Entry): ReadonlyArray<StoredChange> =>
  kind.case === "edit" ? kind.value.changes : [];

const withChanges = (
  entry: Entry,
  changes: ReadonlyArray<StoredChange>,
  writers: ReadonlyArray<Author> = [...entry.writers, nobody],
): Entry => {
  const { kind } = entry;

  if (kind.case !== "edit") {
    return entry;
  }

  const places = new Map([[1, 1]]);

  const placeOf = (writer: number): number => {
    if (writer === 0) {
      return 0;
    }

    const place = places.get(writer) ?? places.size + 1;
    places.set(writer, place);

    return place;
  };

  const value = { ...kind.value, changes: changes.map((change) => renumber(change, placeOf)) };

  return {
    ...entry,
    writers: [...places.keys()].flatMap((writer) => writers[writer - 1] ?? []),
    kind: { case: "edit", value },
  };
};

const usesOf = (changes: ReadonlyArray<StoredChange>): ReadonlyArray<number> => {
  const uses: Array<number> = [];

  for (const change of changes) {
    renumber(change, (writer) => {
      uses.push(writer);

      return writer;
    });
  }

  return uses;
};

const twice = (entry: Entry, writer: number | undefined): Entry => {
  const author = entry.writers[(writer ?? 0) - 1];
  const changes = changesIn(entry);
  const last = usesOf(changes).lastIndexOf(writer ?? -1);

  if (!author || last === -1) {
    return entry;
  }

  let at = -1;

  const next = changes.map((change) =>
    renumber(change, (number) => {
      at += 1;

      return at === last ? entry.writers.length + 1 : number;
    }),
  );

  return withChanges(entry, next, [...entry.writers, author]);
};

const withSecondWriter = (entry: Entry, kind: "fieldSet" | "deleted"): Entry => {
  const changes = changesIn(entry);

  const at = changes.findLastIndex(
    (change) => change.kind.case === kind && usesOf([change]).includes(1),
  );

  const change = changes[at];

  if (!change || entry.writers.length < 2) {
    return entry;
  }

  let left = usesOf([change]).lastIndexOf(1);

  const other = renumber(change, (writer) => {
    left -= 1;

    return left === -1 ? 2 : writer;
  });

  return withChanges(entry, changes.with(at, other));
};

const withOtherAgent = (
  entry: Entry,
  other: (agent: NonNullable<Author["agent"]>) => NonNullable<Author["agent"]>,
): Entry => {
  const at = entry.writers.findLastIndex(({ agent }, index) => index > 0 && agent !== undefined);
  const writer = entry.writers[at];

  return writer?.agent
    ? { ...entry, writers: entry.writers.with(at, { ...writer, agent: other(writer.agent) }) }
    : entry;
};

const swap = (writer: number): number => (writer === 2 ? 3 : writer === 3 ? 2 : writer);

const damageFrame = (entry: Entry, kind: FrameDamage): Entry => {
  const { writers } = entry;

  switch (kind) {
    case "format_2":
      return { ...entry, format: 2 };
    case "format_4":
      return { ...entry, format: 4 };
    case "unknown_entry":
      return { ...entry, kind: { case: "unknown" }, unknown: strangeField };
    case "author_other":
      return { ...entry, writers: writers.with(0, nobody) };
    case "author_twice":
      return twice(entry, 1);
    case "no_writers":
      return { ...entry, writers: [] };
    case "writer_unused":
      return { ...entry, writers: [...writers, nobody] };
    case "writer_missing":
      return { ...entry, writers: writers.slice(0, -1) };
    case "writer_twice": {
      const uses = usesOf(changesIn(entry)).filter((writer) => writer > 1);

      return twice(
        entry,
        uses.findLast((writer, at) => uses.indexOf(writer) < at),
      );
    }

    case "writers_swapped": {
      const [author, second, third, ...rest] = writers;

      if (!author || !second || !third || entry.kind.case !== "edit") {
        return entry;
      }

      const changes = changesIn(entry).map((change) => renumber(change, swap));

      return {
        ...entry,
        writers: [author, third, second, ...rest],
        kind: { case: "edit", value: { ...entry.kind.value, changes } },
      };
    }

    case "replaced_writer_listed":
      return withSecondWriter(entry, "fieldSet");
    case "deleted_writer_listed":
      return withSecondWriter(entry, "deleted");
    case "writer_other_run":
      return withOtherAgent(entry, (agent) => ({ ...agent, run: agent.run === 5 ? 6 : 5 }));
    case "writer_other_person":
      return withOtherAgent(entry, (agent) => ({ ...agent, personId: nobody.id }));
  }
};

const isFrameDamage = (kind: Damage): kind is FrameDamage =>
  !isBadFrame(kind) && frameDamages.some((name) => name === kind);

const damageEntry = (
  entry: Entry,
  before: Entry | undefined,
  kind: Exclude<Damage, BadFrame | Writer0>,
): Entry => {
  if (isFrameDamage(kind)) {
    return damageFrame(entry, kind);
  }

  if (isTreeDamage(kind)) {
    const changes = damageTree(changesIn(entry), kind, entry.writers.length + 1);

    return changes ? withChanges(entry, changes) : entry;
  }

  switch (kind) {
    case "none":
    case "cut_short":
      return entry;
    case "no_changes":
      return withChanges(entry, []);
    case "number_twice":
      return withNumberOf(entry, before);
    case "created_deleted_id":
      return createDeleted(entry, before);
    case "unknown_field":
      return { ...entry, unknown: strangeField };
    case "above_entry_limit":
      return withChanges(entry, createsAboveTheLimit());
    case "far_above_entry_limit":
      return withChanges(entry, [...createsAboveTheLimit(), createOf("n5", 2000)]);
    case "unknown_inner_field":
      return withUnknownParts(entry);
    default: {
      const changes = changesIn(entry);
      const other = entry.writers.length + 1;
      const at = changes.findLastIndex((change) => damageChange(change, kind, other) !== null);
      const damaged = changes[at] && damageChange(changes[at], kind, other);

      return damaged ? withChanges(entry, changes.with(at, damaged)) : entry;
    }
  }
};

const withNumberOf = (entry: Entry, before: Entry | undefined): Entry => {
  const { kind } = entry;

  if (kind.case !== "edit" || before?.kind.case !== "edit") {
    return entry;
  }

  const { clientId, number } = before.kind.value;

  return { ...entry, kind: { case: "edit", value: { ...kind.value, clientId, number } } };
};

const withUnknownParts = (entry: Entry): Entry => {
  const unknown = strangeField;
  const { kind } = entry;

  if (kind.case !== "edit") {
    return entry;
  }

  const { changes } = kind.value;
  const at = changes.findLastIndex((change) => withUnknownInside(change.kind) !== null);

  const next = changes.map(
    (change, index) => (index === at ? withUnknownInside(change.kind) : null) ?? change,
  );

  return {
    ...entry,
    writers: entry.writers.map(({ id, agent }) => ({
      id,
      ...(agent && { agent: { ...agent, unknown } }),
      unknown,
    })),
    kind: { case: "edit", value: { ...kind.value, changes: next, unknown } },
  };
};

const createDeleted = (entry: Entry, before: Entry | undefined): Entry => {
  const [objectId] = (before ? changesIn(before) : []).flatMap(({ kind }) =>
    kind.case === "deleted" ? [kind.value.object.id] : [],
  );

  const changes = changesIn(entry).map((change): StoredChange => {
    const { kind } = change;

    return kind.case === "created" && objectId !== undefined
      ? { kind: { case: "created", value: { ...kind.value, objectId } } }
      : change;
  });

  return withChanges(entry, changes);
};

const damageChange = (
  { kind }: StoredChange,
  damaged: Exclude<ChangeDamage, "unknown_inner_field">,
  other: number,
): StoredChange | null => {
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
      case "replaced_content": {
        const content = otherContent(replaced);

        return content && set({ replaced: content });
      }

      case "replaced_writer_added":
        return replacedWriter === 0 ? set({ replacedWriter: other }) : null;
      case "replaced_writer_missing":
        return replacedWriter === 0 ? null : set({ replacedWriter: 0 });
      case "replaced_writer_other":
        return replacedWriter === 0 ? null : set({ replacedWriter: other });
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

  return kind.case === "deleted" ? damageDeleted(kind.value, damaged, other) : null;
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

  return { kind: { case: "created", value: { objectId, type: "t", ...atTop, fields } } };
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
      const place = { ...kind.value.place, unknown };
      const point = { ...kind.value.point, unknown };
      const value = { ...kind.value, fields, place, point, unknown };

      return { kind: { case: "created", value }, unknown };
    }

    case "fieldSet": {
      const field = inside(kind.value.field);

      return { kind: { case: "fieldSet", value: { ...kind.value, field, unknown } }, unknown };
    }

    case "pointSet": {
      const point = { ...kind.value.point, unknown };
      const replaced = { ...kind.value.replaced, unknown };

      return {
        kind: { case: "pointSet", value: { ...kind.value, point, replaced, unknown } },
        unknown,
      };
    }

    case "orderSet":
      return { kind: { case: "orderSet", value: { ...kind.value, unknown } }, unknown };
    case "moved": {
      const value = {
        ...kind.value,
        place: { ...kind.value.place, unknown },
        point: { ...kind.value.point, unknown },
        replacedPlace: { ...kind.value.replacedPlace, unknown },
        replacedPoint: { ...kind.value.replacedPoint, unknown },
        unknown,
      };

      return { kind: { case: "moved", value }, unknown };
    }

    case "deleted": {
      const { object } = kind.value;

      const fields = object.fields.map(inside);
      const place = { ...object.place, unknown };
      const point = { ...object.point, unknown };

      const ancestors = kind.value.ancestors.map((ancestor) => ({
        ...ancestor,
        point: { ...ancestor.point, unknown },
        unknown,
      }));

      const value = { object: { ...object, fields, place, point, unknown }, ancestors, unknown };

      return { kind: { case: "deleted", value }, unknown };
    }

    case "unknown":
      return null;
  }
};

const damageDeleted = (
  { object, ancestors }: Deleted,
  damaged: ChangeDamage,
  writer: number,
): StoredChange | null => {
  const [first, ...rest] = object.fields;
  const last = object.fields.at(-1);

  if (damaged === "deleted_type") {
    const other = { ...object, type: object.type === "t" ? "T" : "t" };

    return { kind: { case: "deleted", value: { object: other, ancestors } } };
  }

  const withFields = (fields: ReadonlyArray<StoredField>): StoredChange => ({
    kind: { case: "deleted", value: { object: { ...object, fields }, ancestors } },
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
      return withFields([{ ...first, writer }, ...rest]);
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
