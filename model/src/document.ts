import { maxLevels, maxSize, RefusalReason } from "./messages.ts";
import type {
  Ancestor,
  Author,
  Change,
  Create,
  Field,
  From,
  Moved,
  Place,
  Point,
  SavedEdit,
  StoredChange,
  Value,
} from "./messages.ts";
import { byBytes, nothing, textSize, valueOf } from "./values.ts";
import { packObject, plainAuthor, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

interface Held {
  readonly value: Value;
  readonly writer: Author;
}

interface HeldObject {
  readonly type: string;
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly fields: ReadonlyMap<string, Held>;
}

export interface Document {
  readonly objects: ReadonlyMap<string, HeldObject>;
  readonly deleted: ReadonlySet<string>;
}

export const emptyDocument: Document = { objects: new Map(), deleted: new Set() };

interface Draft extends Document {
  readonly objects: Map<string, HeldObject>;
  readonly deleted: Set<string>;
  readonly children: Map<string, Set<string>>;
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

/** An entry does not store what the person saw, so its changes have no `from` to compare. */
export type Seen = "from" | "anything";

export const applyChanges = (
  before: Document,
  changes: ReadonlyArray<Change>,
  by: Author,
  seen: Seen = "from",
): ChangedAll | RefusedChange => {
  const document: Draft = {
    objects: new Map(before.objects),
    deleted: new Set(before.deleted),
    children: childrenIn(before),
  };

  const stored: Array<StoredChange> = [];
  const author = plainAuthor(by);
  const writers = new Writers();
  writers.numberOf(author);

  for (const change of changes) {
    const result = applyChange(document, change, author, writers, seen);

    if (result.tag === "refused") {
      return result;
    }

    stored.push(result.stored);
  }

  const { objects, deleted } = document;

  return { tag: "changed", document: { objects, deleted }, stored, writers: writers.list };
};

const applyChange = (
  document: Draft,
  { kind }: Change,
  author: Author,
  writers: Writers,
  seen: Seen,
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

    return create(document, kind.value, author);
  }

  if (!object) {
    return refused(RefusalReason.objectMissing);
  }

  if (kind.case === "setField") {
    const { name, value } = kind.value.field;
    const old = object.fields.get(name);
    const fields = new Map(object.fields).set(name, { value: plainValue(value), writer: author });
    const next = { ...object, fields };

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

  const { from } = kind.value;

  if (seen === "from" && from && from.parentId !== object.place.parentId) {
    return refused(RefusalReason.moved);
  }

  switch (kind.case) {
    case "setPoint": {
      const point = plainPoint(kind.value.point);
      const replacedWriter = writers.numberOf(object.pointWriter);
      document.objects.set(objectId, { ...object, point, pointWriter: author });
      const value = { objectId, point, replaced: object.point, replacedWriter };

      return { tag: "changed", stored: { kind: { case: "pointSet", value } } };
    }

    case "setOrder": {
      const { order } = kind.value;
      const place = { parentId: object.place.parentId, order };
      const replacedWriter = writers.numberOf(object.placeWriter);
      document.objects.set(objectId, { ...object, place, placeWriter: author });
      const value = { objectId, order, replaced: object.place.order, replacedWriter };

      return { tag: "changed", stored: { kind: { case: "orderSet", value } } };
    }

    case "move": {
      const place = plainPlace(kind.value.place);
      const point = plainPoint(kind.value.point);
      const reason = refusePlace(document, objectId, place, heightOf(document, objectId));

      if (reason !== null) {
        return refused(reason);
      }

      const value: Moved = {
        objectId,
        place,
        point,
        replacedPlace: object.place,
        replacedPlaceWriter: writers.numberOf(object.placeWriter),
        replacedPoint: object.point,
        replacedPointWriter: writers.numberOf(object.pointWriter),
      };

      const next = { ...object, place, placeWriter: author, point, pointWriter: author };
      document.objects.set(objectId, next);
      childrenOf(document, object.place.parentId).delete(objectId);
      childrenOf(document, place.parentId).add(objectId);

      return { tag: "changed", stored: { kind: { case: "moved", value } } };
    }

    case "delete": {
      if (childrenOf(document, objectId).size > 0) {
        return refused(RefusalReason.hasChildren);
      }

      const ancestors = ancestorsOf(document, object.place.parentId);
      document.objects.delete(objectId);
      document.deleted.add(objectId);
      childrenOf(document, object.place.parentId).delete(objectId);
      const deleted = packObject(viewObject(objectId, object), writers);

      return {
        tag: "changed",
        stored: { kind: { case: "deleted", value: { object: deleted, ancestors } } },
      };
    }
  }
};

const childrenIn = ({ objects }: Document): Map<string, Set<string>> => {
  const children = new Map<string, Set<string>>();

  for (const [id, { place }] of objects) {
    childrenOf({ children }, place.parentId).add(id);
  }

  return children;
};

const childrenOf = ({ children }: Pick<Draft, "children">, parentId: string): Set<string> => {
  const known = children.get(parentId) ?? new Set();
  children.set(parentId, known);

  return known;
};

const ancestorsOf = ({ objects }: Document, parentId: string): ReadonlyArray<Ancestor> => {
  const found: Array<Ancestor> = [];
  let id = parentId;

  for (let object = objects.get(id); object; object = objects.get(id)) {
    found.push({ id, point: object.point });
    id = object.place.parentId;
  }

  return found;
};

const heightOf = (document: Draft, id: string): number =>
  1 + Math.max(0, ...[...childrenOf(document, id)].map((child) => heightOf(document, child)));

const refusePlace = (
  document: Draft,
  id: string,
  { parentId }: Place,
  height: number,
): RefusalReason | null => {
  if (parentId !== "") {
    if (document.deleted.has(parentId)) {
      return RefusalReason.parentDeleted;
    }

    if (!document.objects.has(parentId)) {
      return RefusalReason.parentMissing;
    }
  }

  const ancestors = ancestorsOf(document, parentId);

  if (ancestors.some((ancestor) => ancestor.id === id)) {
    return RefusalReason.wouldLoop;
  }

  return ancestors.length + height > maxLevels.canvasObject ? RefusalReason.tooDeep : null;
};

const create = (
  document: Draft,
  { objectId, type, place: wanted, point: at, fields }: Create,
  author: Author,
): Changed | RefusedChange => {
  const reason = refusePlace(document, objectId, wanted, 1);

  if (reason !== null) {
    return refused(reason);
  }

  if (new Set(fields.map((field) => field.name)).size < fields.length) {
    return refused(RefusalReason.fieldTwice);
  }

  if (isTooLarge({ id: objectId, type, fields })) {
    return refused(RefusalReason.objectTooLarge);
  }

  const plain = fields.map(({ name, value }) => ({ name, value: plainValue(value) }));
  const held = new Map(plain.map(({ name, value }) => [name, { value, writer: author }] as const));
  const place = plainPlace(wanted);
  const point = plainPoint(at);
  const writers = { placeWriter: author, pointWriter: author };
  document.objects.set(objectId, { type, place, point, ...writers, fields: held });
  childrenOf(document, place.parentId).add(objectId);

  return {
    tag: "changed",
    stored: { kind: { case: "created", value: { objectId, type, place, point, fields: plain } } },
  };
};

const notStored: From = { parentId: "" };

/** Only for `applyChanges` with `anything` seen. */
export const requestOf = ({ kind }: StoredChange): Change => {
  switch (kind.case) {
    case "created":
      return { kind: { case: "create", value: kind.value } };
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return { kind: { case: "setField", value: { objectId, field } } };
    }

    case "pointSet": {
      const { objectId, point } = kind.value;

      return { kind: { case: "setPoint", value: { objectId, from: notStored, point } } };
    }

    case "orderSet": {
      const { objectId, order } = kind.value;

      return { kind: { case: "setOrder", value: { objectId, from: notStored, order } } };
    }

    case "moved": {
      const { objectId, place, point } = kind.value;

      return { kind: { case: "move", value: { objectId, place, point } } };
    }

    case "deleted": {
      const objectId = kind.value.object.id;

      return { kind: { case: "delete", value: { objectId, from: notStored } } };
    }

    case "unknown":
      return { kind };
  }
};

export const plainEdit = ({ clientId, number, digest, changes }: SavedEdit): SavedEdit => ({
  clientId,
  number,
  digest,
  changes: changes.map(plainStored),
});

const plainStored = ({ kind }: StoredChange): StoredChange => {
  switch (kind.case) {
    case "created": {
      const { objectId, type, fields } = kind.value;
      const place = plainPlace(kind.value.place);
      const point = plainPoint(kind.value.point);
      const value = { objectId, type, place, point, fields: fields.map(plainField) };

      return { kind: { case: "created", value } };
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

    case "pointSet": {
      const { objectId, replacedWriter } = kind.value;
      const point = plainPoint(kind.value.point);
      const replaced = plainPoint(kind.value.replaced);

      return {
        kind: { case: "pointSet", value: { objectId, point, replaced, replacedWriter } },
      };
    }

    case "orderSet": {
      const { objectId, order, replaced, replacedWriter } = kind.value;

      return {
        kind: { case: "orderSet", value: { objectId, order, replaced, replacedWriter } },
      };
    }

    case "moved": {
      const { objectId, replacedPlaceWriter, replacedPointWriter } = kind.value;

      const value = {
        objectId,
        place: plainPlace(kind.value.place),
        point: plainPoint(kind.value.point),
        replacedPlace: plainPlace(kind.value.replacedPlace),
        replacedPlaceWriter,
        replacedPoint: plainPoint(kind.value.replacedPoint),
        replacedPointWriter,
      };

      return { kind: { case: "moved", value } };
    }

    case "deleted": {
      const { id, type, fields, placeWriter, pointWriter } = kind.value.object;

      const object = {
        id,
        type,
        fields: fields.map((field) => ({ ...plainField(field), writer: field.writer })),
        place: plainPlace(kind.value.object.place),
        placeWriter,
        point: plainPoint(kind.value.object.point),
        pointWriter,
      };

      const ancestors = kind.value.ancestors.map((ancestor) => ({
        id: ancestor.id,
        point: plainPoint(ancestor.point),
      }));

      return { kind: { case: "deleted", value: { object, ancestors } } };
    }

    case "unknown":
      return { kind };
  }
};

const plainField = ({ name, value }: Field): Field => ({ name, value: plainValue(value) });

const plainPlace = ({ parentId, order }: Place): Place => ({ parentId, order });

const plainPoint = ({ x, y }: Point): Point => ({ x, y });

const plainValue = ({ kind }: Value): Value => (kind.case === "nothing" ? nothing : valueOf(kind));

export interface Sized {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<Field>;
}

export const objectSize = ({ id, type, fields }: Sized): number =>
  fields.reduce(
    (size, { name, value }) => size + 256 + textSize(name) + valueSize(value),
    512 + textSize(id) + textSize(type),
  );

export const entrySize = (changes: ReadonlyArray<StoredChange>): number =>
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

    case "pointSet":
      return 256 + textSize(kind.value.objectId);
    case "orderSet":
      return 512 + textSize(kind.value.objectId);
    case "moved":
      return 768 + textSize(kind.value.objectId);
    case "deleted":
      return objectSize(kind.value.object) + 256 * kind.value.ancestors.length;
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

const isTooLarge = (object: Sized): boolean => objectSize(object) > maxSize.canvasObject;

export const viewObjects = (document: Document): ReadonlyArray<NamedObject> =>
  [...document.objects]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([id, object]) => viewObject(id, object));

export const findObject = (document: Document, id: string): NamedObject | null => {
  const object = document.objects.get(id);

  return object ? viewObject(id, object) : null;
};

const viewObject = (id: string, { type, fields, ...tree }: HeldObject): NamedObject => ({
  id,
  type,
  ...tree,
  fields: [...fields]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([name, { value, writer }]) => ({ name, value, writer })),
});

const refused = (reason: RefusalReason): RefusedChange => ({ tag: "refused", reason });
