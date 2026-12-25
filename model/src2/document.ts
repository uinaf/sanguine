import { maxSize, RefusalReason } from "./messages.ts";
import type {
  Author,
  Change,
  Create,
  Entry,
  Field,
  SavedEdit,
  StoredChange,
  UndoneObject,
  Value,
} from "./messages.ts";
import { byBytes, nothing, textSize, valueOf } from "./values.ts";
import { packObject, plainAuthor, sameAuthor, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

export interface Held {
  readonly value: Value;
  readonly writer: Author;
  /** The position of the entry that last wrote it. */
  readonly at: number;
}

export interface HeldObject {
  readonly type: string;
  readonly fields: ReadonlyMap<string, Held>;
  /** The position of the last undo that took a field away, or 0. */
  readonly goneAt: number;
}

export interface Document {
  readonly objects: ReadonlyMap<string, HeldObject>;
  readonly deleted: ReadonlySet<string>;
}

export const emptyDocument: Document = { objects: new Map(), deleted: new Set() };

interface Draft extends Document {
  readonly objects: Map<string, HeldObject>;
  readonly deleted: Set<string>;
}

export interface RefusedChange {
  readonly tag: "refused";
  readonly reason: RefusalReason;
}

interface Changed {
  readonly tag: "changed";
  readonly stored: StoredChange;
}

interface ChangedAll {
  readonly tag: "changed";
  readonly document: Document;
  readonly stored: ReadonlyArray<StoredChange>;
  readonly writers: ReadonlyArray<Author>;
}

export const applyChanges = (
  before: Document,
  changes: ReadonlyArray<Change>,
  by: Author,
  position: number,
): ChangedAll | RefusedChange => {
  const document: Draft = { objects: new Map(before.objects), deleted: new Set(before.deleted) };
  const stored: Array<StoredChange> = [];
  const author = plainAuthor(by);
  const writers = new Writers();
  writers.numberOf(author);

  for (const change of changes) {
    const result = applyChange(document, change, { author, position }, writers);

    if (result.tag === "refused") {
      return result;
    }

    stored.push(result.stored);
  }

  return { tag: "changed", document, stored, writers: writers.list };
};

interface By {
  readonly author: Author;
  readonly position: number;
}

const applyChange = (
  document: Draft,
  { kind }: Change,
  by: By,
  writers: Writers,
): Changed | RefusedChange => {
  if (kind.case === "unknown") {
    return refused(RefusalReason.unknownKind);
  }

  const { objectId } = kind.value;

  if (document.deleted.has(objectId)) {
    return refused(RefusalReason.objectDeleted);
  }

  const object = document.objects.get(objectId);

  if (kind.case === "create") {
    if (object) {
      return refused(RefusalReason.objectExists);
    }

    return create(document, kind.value, by);
  }

  if (!object) {
    return refused(RefusalReason.objectMissing);
  }

  if (kind.case === "setField") {
    const { name, value } = kind.value.field;
    const old = object.fields.get(name);
    const held = { value: plainValue(value), writer: by.author, at: by.position };
    const next = { ...object, fields: new Map(object.fields).set(name, held) };

    if (isTooLarge(viewObject(objectId, next))) {
      return refused(RefusalReason.objectTooLarge);
    }

    const stored: StoredChange = {
      kind: {
        case: "fieldSet",
        value: {
          objectId,
          field: { name, value: plainValue(value) },
          replaced: old?.value ?? nothing,
          replacedWriter: old ? writers.numberOf(old.writer) : 0,
        },
      },
    };

    document.objects.set(objectId, next);

    return { tag: "changed", stored };
  }

  document.objects.delete(objectId);
  document.deleted.add(objectId);
  const deleted = packObject(viewObject(objectId, object), writers);

  return {
    tag: "changed",
    stored: { kind: { case: "deleted", value: { object: deleted } } },
  };
};

const create = (
  document: Draft,
  { objectId, type, fields }: Create,
  { author: writer, position: at }: By,
): Changed | RefusedChange => {
  if (new Set(fields.map((field) => field.name)).size < fields.length) {
    return refused(RefusalReason.fieldTwice);
  }

  if (isTooLarge({ id: objectId, type, fields })) {
    return refused(RefusalReason.objectTooLarge);
  }

  const plain = fields.map(({ name, value }) => ({ name, value: plainValue(value) }));
  const held = new Map(plain.map(({ name, value }) => [name, { value, writer, at }] as const));
  document.objects.set(objectId, { type, fields: held, goneAt: 0 });

  return {
    tag: "changed",
    stored: { kind: { case: "created", value: { objectId, type, fields: plain } } },
  };
};

export const requestOf = ({ kind }: StoredChange): Change => {
  switch (kind.case) {
    case "created":
      return { kind: { case: "create", value: kind.value }, seenUpTo: 0 };
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return { kind: { case: "setField", value: { objectId, field } }, seenUpTo: 0 };
    }

    case "deleted":
      return { kind: { case: "delete", value: { objectId: kind.value.object.id } }, seenUpTo: 0 };
    case "unknown":
      return { kind, seenUpTo: 0 };
  }
};

export const plainEdit = ({
  clientId,
  number,
  digest,
  oldestOpenEdit,
  changes,
}: SavedEdit): SavedEdit => ({
  clientId,
  number,
  digest,
  oldestOpenEdit,
  changes: changes.map(plainStored),
});

const plainStored = ({ kind }: StoredChange): StoredChange => {
  switch (kind.case) {
    case "created": {
      const { objectId, type, fields } = kind.value;

      return {
        kind: { case: "created", value: { objectId, type, fields: fields.map(plainField) } },
      };
    }

    case "fieldSet": {
      const { objectId, field, replaced, replacedWriter } = kind.value;

      return {
        kind: {
          case: "fieldSet",
          value: {
            objectId,
            field: plainField(field),
            replaced: plainValue(replaced),
            replacedWriter,
          },
        },
      };
    }

    case "deleted": {
      const { id, type, fields } = kind.value.object;

      const plain = fields.map((field) => ({ ...plainField(field), writer: field.writer }));

      return { kind: { case: "deleted", value: { object: { id, type, fields: plain } } } };
    }

    case "unknown":
      return { kind };
  }
};

const plainField = ({ name, value }: Field): Field => ({ name, value: plainValue(value) });

export const plainValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? nothing : valueOf(kind);

export interface Sized {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<Field>;
}

export const objectSize = ({ id, type, fields }: Sized): number =>
  fields.reduce(
    (size, { name, value }) => size + 256 + textSize(name) + valueSize(value),
    256 + textSize(id) + textSize(type),
  );

export const changesSize = (changes: ReadonlyArray<StoredChange>): number =>
  changes.reduce((size, change) => size + storedSize(change), 1024);

export const undoSize = (objects: ReadonlyArray<UndoneObject>): number =>
  objects.reduce((size, object) => size + undoneSize(object), 1024);

export const entrySize = ({ kind }: Pick<Entry, "kind">): number => {
  switch (kind.case) {
    case "edit":
      return changesSize(kind.value.changes);
    case "runStarted":
      return 1024 + textSize(kind.value.name);
    case "undo":
      return undoSize(kind.value.objects);
    case "runEnded":
    case "unknown":
      return 1024;
  }
};

const undoneSize = ({ objectId, back, keptParts }: UndoneObject): number => {
  const named = keptParts.filter(({ field }) => field !== "");

  const fields = [
    ...back.map(
      ({ name, value, replaced }) =>
        textSize(name) + (value ? valueSize(value) : 0) + valueSize(replaced),
    ),
    ...named.map(({ field }) => textSize(field)),
  ];

  return fields.reduce((size, field) => size + 256 + field, 256 + textSize(objectId));
};

const storedSize = ({ kind }: StoredChange): number => {
  switch (kind.case) {
    case "created":
      return objectSize({ ...kind.value, id: kind.value.objectId });
    case "fieldSet": {
      const { objectId, field, replaced } = kind.value;
      const content = valueSize(field.value) + valueSize(replaced);

      return 256 + textSize(objectId) + textSize(field.name) + content;
    }

    case "deleted":
      return objectSize(kind.value.object);
    case "unknown":
      return 0;
  }
};

export const valueSize = ({ kind }: Value): number => {
  if (kind.case === "text") {
    return textSize(kind.value);
  }

  return kind.case === "data" ? kind.value.length : 0;
};

export const isTooLarge = (object: Sized): boolean => objectSize(object) > maxSize.canvasObject;

export const viewObjects = (document: Document): ReadonlyArray<NamedObject> =>
  [...document.objects]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([id, object]) => viewObject(id, object));

export const findObject = (document: Document, id: string): NamedObject | null => {
  const object = document.objects.get(id);

  return object ? viewObject(id, object) : null;
};

export const viewObject = (id: string, { type, fields }: HeldObject): NamedObject => ({
  id,
  type,
  fields: [...fields]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([name, { value, writer }]) => ({ name, value, writer })),
});

/**
 * Whether somebody else has written what this change would write, after the agent saw the object. A
 * number above the head says so too. Step 8 of section 4 of SPEC.md.
 */
export const isUnseen = (
  { objects }: Document,
  { kind }: Change,
  { by, seen, head }: { readonly by: Author; readonly seen: number; readonly head: number },
): boolean => {
  if (kind.case === "create" || kind.case === "unknown") {
    return false;
  }

  const object = objects.get(kind.value.objectId);

  if (!object) {
    return false;
  }

  const isNew = ({ at, writer }: Held): boolean => at > seen && !sameAuthor(writer, by);
  const isGoneNew = object.goneAt > seen;

  if (seen > head) {
    return true;
  }

  if (kind.case === "delete") {
    return isGoneNew || [...object.fields.values()].some(isNew);
  }

  const field = object.fields.get(kind.value.field.name);

  return field ? isNew(field) : isGoneNew;
};

export const refused = (reason: RefusalReason): RefusedChange => ({ tag: "refused", reason });
