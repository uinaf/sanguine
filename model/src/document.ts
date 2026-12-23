import { maxSize, RefusalReason } from "./messages.ts";
import type {
  CanvasObject,
  Change,
  Create,
  Entry,
  Field,
  StoredChange,
  Value,
} from "./messages.ts";
import { byBytes, nothing, textSize, valueOf } from "./values.ts";

interface Held {
  readonly value: Value;
  readonly writer: string;
}

interface HeldObject {
  readonly type: string;
  readonly fields: ReadonlyMap<string, Held>;
}

export interface Document {
  readonly objects: ReadonlyMap<string, HeldObject>;
  readonly deleted: ReadonlySet<string>;
}

export const emptyDocument: Document = { objects: new Map(), deleted: new Set() };

export interface RefusedChange {
  readonly tag: "refused";
  readonly reason: RefusalReason;
}

interface Changed {
  readonly tag: "changed";
  readonly document: Document;
  readonly stored: StoredChange;
}

interface ChangedAll {
  readonly tag: "changed";
  readonly document: Document;
  readonly stored: readonly StoredChange[];
}

export type SizeCheck = "check_sizes" | "any_size";

export const applyChanges = (
  before: Document,
  changes: readonly Change[],
  author: string,
  sizes: SizeCheck,
): ChangedAll | RefusedChange => {
  let document = before;
  const stored: StoredChange[] = [];

  for (const change of changes) {
    const result = applyChange(document, change, author, sizes);
    if (result.tag === "refused") return result;
    document = result.document;
    stored.push(result.stored);
  }

  return { tag: "changed", document, stored };
};

const applyChange = (
  document: Document,
  { kind }: Change,
  author: string,
  sizes: SizeCheck,
): Changed | RefusedChange => {
  if (kind.case === "unknown") return refused(RefusalReason.unknownKind);

  const { objectId } = kind.value;
  if (document.deleted.has(objectId)) return refused(RefusalReason.objectDeleted);

  const object = document.objects.get(objectId);
  if (kind.case === "create") {
    if (object) return refused(RefusalReason.objectExists);
    return create(document, kind.value, author, sizes);
  }
  if (!object) return refused(RefusalReason.objectMissing);

  if (kind.case === "setField") {
    const { name, value } = kind.value.field;
    const old = object.fields.get(name);
    const fields = new Map(object.fields).set(name, { value: plainValue(value), writer: author });
    const next = { type: object.type, fields };
    if (sizes === "check_sizes" && isTooLarge(viewObject(objectId, next))) {
      return refused(RefusalReason.objectTooLarge);
    }
    const stored: StoredChange = {
      kind: {
        case: "fieldSet",
        value: {
          objectId,
          field: { name, value: plainValue(value) },
          replaced: old?.value ?? nothing,
          ...(old && { replacedWriter: { id: old.writer } }),
        },
      },
    };
    return { tag: "changed", document: withObject(document, objectId, next), stored };
  }

  const objects = new Map(document.objects);
  objects.delete(objectId);
  return {
    tag: "changed",
    document: { objects, deleted: new Set(document.deleted).add(objectId) },
    stored: { kind: { case: "deleted", value: { object: viewObject(objectId, object) } } },
  };
};

const create = (
  document: Document,
  { objectId, type, fields }: Create,
  author: string,
  sizes: SizeCheck,
): Changed | RefusedChange => {
  if (new Set(fields.map((field) => field.name)).size < fields.length) {
    return refused(RefusalReason.fieldTwice);
  }
  if (sizes === "check_sizes" && isTooLarge({ id: objectId, type, fields })) {
    return refused(RefusalReason.objectTooLarge);
  }
  const plain = fields.map(({ name, value }) => ({ name, value: plainValue(value) }));
  const held = new Map(plain.map(({ name, value }) => [name, { value, writer: author }] as const));
  return {
    tag: "changed",
    document: withObject(document, objectId, { type, fields: held }),
    stored: { kind: { case: "created", value: { objectId, type, fields: plain } } },
  };
};

export const requestOf = ({ kind }: StoredChange): Change => {
  switch (kind.case) {
    case "created":
      return { kind: { case: "create", value: kind.value } };
    case "fieldSet": {
      const { objectId, field } = kind.value;
      return { kind: { case: "setField", value: { objectId, field } } };
    }
    case "deleted":
      return { kind: { case: "delete", value: { objectId: kind.value.object.id } } };
    case "unknown":
      return { kind };
  }
};

export const plainEntry = (entry: Entry): Entry => ({
  format: entry.format,
  author: { id: entry.author.id },
  clientId: entry.clientId,
  editNumber: entry.editNumber,
  digest: entry.digest,
  changes: entry.changes.map(plainStored),
});

const plainStored = ({ kind }: StoredChange): StoredChange => {
  switch (kind.case) {
    case "created": {
      const { objectId, type, fields } = kind.value;
      return { kind: { case: "created", value: { objectId, type, fields: fields.map(plainField) } } };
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
            ...(replacedWriter && { replacedWriter: { id: replacedWriter.id } }),
          },
        },
      };
    }
    case "deleted": {
      const { id, type, fields } = kind.value.object;
      const plain = fields.map((field) => ({
        ...plainField(field),
        writer: { id: field.writer.id },
      }));
      return { kind: { case: "deleted", value: { object: { id, type, fields: plain } } } };
    }
    case "unknown":
      return { kind };
  }
};

const plainField = ({ name, value }: Field): Field => ({ name, value: plainValue(value) });

const plainValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? nothing : valueOf(kind);

export interface Sized {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly Field[];
}

export const objectSize = ({ id, type, fields }: Sized): number =>
  fields.reduce(
    (size, { name, value }) => size + 256 + textSize(name) + valueSize(value),
    256 + textSize(id) + textSize(type),
  );

export const entrySize = (changes: readonly StoredChange[]): number =>
  changes.reduce((size, change) => size + storedSize(change), 1024);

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
  if (kind.case === "text") return textSize(kind.value);
  return kind.case === "data" ? kind.value.length : 0;
};

const isTooLarge = (object: Sized): boolean => objectSize(object) > maxSize.canvasObject;

export const viewObjects = (document: Document): readonly CanvasObject[] =>
  [...document.objects]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([id, object]) => viewObject(id, object));

const viewObject = (id: string, { type, fields }: HeldObject): CanvasObject => ({
  id,
  type,
  fields: [...fields]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([name, { value, writer }]) => ({ name, value, writer: { id: writer } })),
});

const withObject = (document: Document, id: string, object: HeldObject): Document => ({
  ...document,
  objects: new Map(document.objects).set(id, object),
});

const refused = (reason: RefusalReason): RefusedChange => ({ tag: "refused", reason });
