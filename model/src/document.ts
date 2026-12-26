import { maxLevels, maxSize, RefusalReason } from "./messages.ts";
import type {
  Ancestor,
  Author,
  Change,
  Create,
  Entry,
  Field,
  From,
  Moved,
  Place,
  Point,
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
  readonly place: Place;
  readonly placeWriter: Author;
  readonly placeAt: number;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly pointAt: number;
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
  readonly children: Map<string, Set<string>>;
  readonly own: Map<HeldObject["fields"], Map<string, Held>>;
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
  position: number,
  seen: Seen = "from",
): ChangedAll | RefusedChange => {
  const document: Draft = {
    objects: new Map(before.objects),
    deleted: new Set(before.deleted),
    children: childrenIn(before),
    own: new Map(),
  };

  const stored: Array<StoredChange> = [];
  const author = plainAuthor(by);
  const writers = new Writers();
  writers.numberOf(author);

  for (const change of changes) {
    const result = applyChange(document, change, { author, position }, writers, seen);

    if (result.tag === "refused") {
      return result;
    }

    stored.push(result.stored);
  }

  const { objects, deleted } = document;

  return { tag: "changed", document: { objects, deleted }, stored, writers: writers.list };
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

    return create(document, kind.value, by);
  }

  if (!object) {
    return refused(RefusalReason.objectMissing);
  }

  if (kind.case === "setField") {
    const { name, value } = kind.value.field;
    const old = object.fields.get(name);
    const held = { value: plainValue(value), writer: by.author, at: by.position };
    const fields = document.own.get(object.fields) ?? new Map(object.fields);
    const size = heldSize(objectId, object) + fieldSize(name, held.value) - sizeOfOld(name, old);

    if (size > maxSize.canvasObject) {
      return refused(RefusalReason.objectTooLarge);
    }

    const next = { ...object, fields: fields.set(name, held) };
    document.own.set(fields, fields);
    heldSizes.set(next, size);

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

  const { author, position: at } = by;
  const { from } = kind.value;

  if (seen === "from" && from && from.parentId !== object.place.parentId) {
    return refused(RefusalReason.moved);
  }

  switch (kind.case) {
    case "setPoint": {
      const point = plainPoint(kind.value.point);
      const replacedWriter = writers.numberOf(object.pointWriter);
      document.objects.set(objectId, { ...object, point, pointWriter: author, pointAt: at });
      const value = { objectId, point, replaced: object.point, replacedWriter };

      return { tag: "changed", stored: { kind: { case: "pointSet", value } } };
    }

    case "setOrder": {
      const { order } = kind.value;
      const place = { parentId: object.place.parentId, order };
      const replacedWriter = writers.numberOf(object.placeWriter);
      document.objects.set(objectId, { ...object, place, placeWriter: author, placeAt: at });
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

      const writer = { placeWriter: author, placeAt: at, pointWriter: author, pointAt: at };
      document.objects.set(objectId, { ...object, place, point, ...writer });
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
  { objectId, type, place: wanted, point: wantedPoint, fields }: Create,
  { author: writer, position: at }: By,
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
  const held = new Map(plain.map(({ name, value }) => [name, { value, writer, at }] as const));
  const place = plainPlace(wanted);
  const point = plainPoint(wantedPoint);

  const placed = {
    place,
    placeWriter: writer,
    placeAt: at,
    point,
    pointWriter: writer,
    pointAt: at,
  };

  document.objects.set(objectId, { type, ...placed, fields: held, goneAt: 0 });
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
      return { kind: { case: "create", value: kind.value }, seenUpTo: 0 };
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return { kind: { case: "setField", value: { objectId, field } }, seenUpTo: 0 };
    }

    case "pointSet": {
      const { objectId, point } = kind.value;

      return {
        kind: { case: "setPoint", value: { objectId, from: notStored, point } },
        seenUpTo: 0,
      };
    }

    case "orderSet": {
      const { objectId, order } = kind.value;

      return {
        kind: { case: "setOrder", value: { objectId, from: notStored, order } },
        seenUpTo: 0,
      };
    }

    case "moved": {
      const { objectId, place, point } = kind.value;

      return { kind: { case: "move", value: { objectId, place, point } }, seenUpTo: 0 };
    }

    case "deleted": {
      const objectId = kind.value.object.id;

      return { kind: { case: "delete", value: { objectId, from: notStored } }, seenUpTo: 0 };
    }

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

export const plainValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? nothing : valueOf(kind);

const plainPlace = ({ parentId, order }: Place): Place => ({ parentId, order });

const plainPoint = ({ x, y }: Point): Point => ({ x, y });

export interface Sized {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<Field>;
}

const fieldSize = (name: string, value: Value): number => 256 + textSize(name) + valueSize(value);

const sizeOfOld = (name: string, old: Held | undefined): number =>
  old ? fieldSize(name, old.value) : 0;

const heldSizes = new WeakMap<HeldObject, number>();

/** The same as `objectSize`. It is kept, because sorting and adding up all fields after each change is slow. */
export const heldSize = (id: string, object: HeldObject): number => {
  const known = heldSizes.get(object);

  if (known !== undefined) {
    return known;
  }

  const fields = [...object.fields].map(([name, { value }]) => ({ name, value }));
  const size = objectSize({ id, type: object.type, fields });
  heldSizes.set(object, size);

  return size;
};

export const objectSize = ({ id, type, fields }: Sized): number =>
  fields.reduce(
    (size, { name, value }) => size + fieldSize(name, value),
    512 + textSize(id) + textSize(type),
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
    case "accessEnded":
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

export const isTooLarge = (object: Sized): boolean => objectSize(object) > maxSize.canvasObject;

export const viewObjects = (document: Document): ReadonlyArray<NamedObject> =>
  [...document.objects]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([id, object]) => viewObject(id, object));

export const findObject = (document: Document, id: string): NamedObject | null => {
  const object = document.objects.get(id);

  return object ? viewObject(id, object) : null;
};

export const viewObject = (
  id: string,
  { type, place, placeWriter, point, pointWriter, fields }: HeldObject,
): NamedObject => ({
  id,
  type,
  ...{ place, placeWriter, point, pointWriter },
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

  const isNew = ({ at, writer }: Pick<Held, "at" | "writer">): boolean =>
    at > seen && !sameAuthor(writer, by);

  const isPlaceNew = isNew({ at: object.placeAt, writer: object.placeWriter });
  const isPointNew = isNew({ at: object.pointAt, writer: object.pointWriter });
  const isGoneNew = object.goneAt > seen;

  if (seen > head) {
    return true;
  }

  switch (kind.case) {
    case "setPoint":
      return isPointNew;
    case "setOrder":
      return isPlaceNew;
    case "move":
      return isPlaceNew || isPointNew;
    case "delete":
      return isGoneNew || isPlaceNew || isPointNew || [...object.fields.values()].some(isNew);
    case "setField": {
      const field = object.fields.get(kind.value.field.name);

      return field ? isNew(field) : isGoneNew;
    }
  }
};

/** What an agent may not touch while people hold these ids. Sections 4 and 5a of SPEC.md. */
export interface Cover {
  /** It is held, or lies inside something held. */
  readonly isInside: (id: string) => boolean;
  /** The same, or something held lies inside it. */
  readonly isCovered: (id: string) => boolean;
}

export const coverOf = (document: Document, held: ReadonlySet<string>): Cover => {
  const above = new Set<string>();

  for (const id of held) {
    let object = document.objects.get(id);

    while (object && object.place.parentId !== "" && !above.has(object.place.parentId)) {
      above.add(object.place.parentId);
      object = document.objects.get(object.place.parentId);
    }
  }

  const isInside = (id: string): boolean => {
    const object = document.objects.get(id);

    return object !== undefined && (held.has(id) || isInside(object.place.parentId));
  };

  return { isInside, isCovered: (id) => isInside(id) || above.has(id) };
};

const chainOf = (document: Document, id: string): ReadonlyArray<string> => {
  const object = document.objects.get(id);

  return object ? [id, ...chainOf(document, object.place.parentId)] : [];
};

/** The held ids that stand in the way of a change to `objects`, or of something new in `parents`. */
export const inTheWay = (
  document: Document,
  held: ReadonlySet<string>,
  {
    objects,
    parents,
  }: { readonly objects: ReadonlySet<string>; readonly parents: ReadonlySet<string> },
): ReadonlyArray<string> => {
  const around = new Set([...objects, ...parents].flatMap((id) => chainOf(document, id)));

  return [...held].filter(
    (id) => around.has(id) || chainOf(document, id).some((outer) => objects.has(outer)),
  );
};

/** Whether the objects are a tree as section 2 of SPEC.md says. */
export const isTree = (
  objects: ReadonlyArray<{ readonly id: string; readonly place: Place }>,
): boolean => {
  const parents = new Map(objects.map(({ id, place }) => [id, place.parentId]));

  return objects.every(({ id }) => {
    let at: string | undefined = id;
    let level = 0;

    while (at !== undefined && at !== "" && level <= maxLevels.canvasObject) {
      at = parents.get(at);
      level += 1;
    }

    return at === "" && level <= maxLevels.canvasObject;
  });
};

export const refused = (reason: RefusalReason): RefusedChange => ({ tag: "refused", reason });
