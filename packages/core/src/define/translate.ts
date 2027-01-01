import { largestName } from "../name.ts";
import {
  type Change as SavedChange,
  encodeEditContent,
  type Field,
  type Point,
  type Value,
} from "@sanguine.build/proto/v1";
import { boolean, instance, is, null_, number, pipe, safeInteger, string, union } from "valibot";

import type { AnyCanvas, AnyNodeOf, ChangeFor, NodesIn } from "./canvas.ts";
import type { At, Change } from "./change.ts";
import { type FieldSchema, findProblem, type StoredValue } from "./field.ts";
import {
  type AnyNode,
  type NodeId,
  type NodeOf,
  onCanvas,
  partsOfAPixel,
  placeNames,
  sizeNames,
} from "./node.ts";

type SavedObject = {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<Pick<Field, "name" | "value">>;
  readonly place: { readonly parentId: string; readonly order?: Uint8Array };
  readonly point: Point;
};

type PlacedObject = Pick<SavedObject, "id" | "place" | "point">;

type PlacedObjects = { readonly get: (id: string) => PlacedObject | undefined };

const isNodeId = (id: string): id is NodeId => id !== "";

const farthest = 2 ** 47 - 1;

const Stored = union([null_(), boolean(), pipe(number(), safeInteger()), string()]);

const isPlaceName = (name: string): boolean => placeNames.some((each) => each === name);
const isSizeName = (name: string): boolean => sizeNames.some((each) => each === name);

const typeIn = <C extends AnyCanvas>(canvas: C, name: string): NodesIn<C> | undefined =>
  canvas.nodes.find((each) => each.name === name);

function readValue({ kind }: Value): StoredValue | undefined {
  switch (kind.case) {
    case "nothing":
      return null;
    case "flag":
    case "whole":
    case "text":
      return kind.value;
    case "data":
    case "unknown":
      return undefined;
  }
}

function toValue(value: StoredValue): Value {
  if (value === null) {
    return { kind: { case: "nothing", value: {} } };
  }

  if (is(boolean(), value)) {
    return { kind: { case: "flag", value } };
  }

  return is(number(), value)
    ? { kind: { case: "whole", value } }
    : { kind: { case: "text", value } };
}

const inPixels = (name: string, value: StoredValue): StoredValue =>
  isSizeName(name) && is(number(), value) ? value / partsOfAPixel : value;

const pointInPixels = ({ x, y }: Point) => ({ x: x / partsOfAPixel, y: y / partsOfAPixel });

type PartsPoint = { readonly x: number; readonly y: number };

function canvasPoint(object: PlacedObject, objects?: PlacedObjects): PartsPoint {
  let x = object.point.x;
  let y = object.point.y;
  let parent = objects?.get(object.place.parentId);
  const seen = new Set([object.id]);

  while (parent !== undefined && !seen.has(parent.id)) {
    seen.add(parent.id);
    x += parent.point.x;
    y += parent.point.y;
    parent = objects?.get(parent.place.parentId);
  }

  return { x, y };
}

function fits(schema: FieldSchema, value: StoredValue | undefined): boolean {
  try {
    return findProblem(schema, value) === undefined;
  } catch {
    return false;
  }
}

const isNode = <N extends AnyNode>(
  { "~definition": { fields } }: N,
  node: { readonly [name: string]: StoredValue | undefined },
): node is NodeOf<N> & typeof node =>
  placeNames.every((name) => is(number(), node[name])) &&
  [...fields].every(([name, schema]) => fits(schema, node[name]));

/**
 * One saved object as a node of this canvas. `undefined` when the canvas has no such type, or a
 * field does not fit it. A check that throws an error counts as a value that does not fit, so one old
 * value cannot hide all others.
 */
export function readNode<C extends AnyCanvas>(
  canvas: C,
  object: SavedObject,
  objects?: PlacedObjects,
): AnyNodeOf<C> | undefined {
  const type = typeIn(canvas, object.type);

  if (type === undefined) {
    return undefined;
  }

  const { fields, defaults } = type["~definition"];

  const saved = object.fields
    .filter(({ name }) => fields.has(name) || isSizeName(name))
    .map(({ name, value }) => [name, readValue(value)] as const);

  const parentId = object.place.parentId;
  const { x, y } = canvasPoint(object, objects);

  const node = {
    ...Object.fromEntries(defaults),
    ...Object.fromEntries(
      saved.map(([name, value]) => [name, value === undefined ? value : inPixels(name, value)]),
    ),
    ...{
      id: object.id,
      type: type.name,
      parent: isNodeId(parentId) ? parentId : null,
      x: x / partsOfAPixel,
      y: y / partsOfAPixel,
    },
  };

  return isNode<NodesIn<C>>(type, node) ? node : undefined;
}

class Invalid extends Error {
  override readonly name = "Invalid";
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

export type Written =
  | { tag: "changes"; changes: Array<SavedChange>; ids: Array<string> }
  | { tag: "invalid"; field: string; message: string };

function writeFields({ name: type, "~definition": { fields } }: AnyNode, given: object) {
  return Object.entries(given).flatMap(
    ([name, value]: [string, StoredValue | undefined]): Array<Field> => {
      if (value === undefined) {
        return [];
      }

      const schema = fields.get(name);

      if (schema === undefined) {
        throw new Invalid(name, `${type} has no field ${name}.`);
      }

      const problem = findProblem(schema, value);

      if (problem !== undefined) {
        throw new Invalid(name, `${name} of ${type} ${problem}.`);
      }

      if (!is(Stored, value)) {
        throw new Invalid(
          name,
          `${name} of ${type} must be a text, a whole number, true, false or null.`,
        );
      }

      return [{ name, value: toValue(value) }];
    },
  );
}

const withoutUndefined = (given: object): object =>
  Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));

const inParts = (pixels: StoredValue | undefined): number =>
  is(number(), pixels) ? Math.round(pixels * partsOfAPixel) : Number.NaN;

function writeSize({ name: type, "~definition": { size } }: AnyNode, at: Partial<At> | undefined) {
  const given = { ...size, ...withoutUndefined(at ?? {}) };

  return sizeNames.map((name): Field => {
    const value = inParts(given[name]);

    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Invalid(name, `${name} of ${type} must be a number of pixels above 0.`);
    }

    return { name, value: { kind: { case: "whole", value } } };
  });
}

const checked = (type: string, name: "x" | "y", parts: number): number => {
  if (!Number.isSafeInteger(parts)) {
    throw new Invalid(name, `${name} of ${type} must be a number of pixels.`);
  }

  if (Math.abs(parts) > farthest) {
    throw new Invalid(name, `${name} of ${type} is too far away from 0.`);
  }

  return parts;
};

const checkPart = (type: string, name: "x" | "y", value: StoredValue | undefined): number =>
  checked(type, name, inParts(value));

const checkedPoint = (type: string, x: number, y: number): Point => ({
  x: checked(type, "x", x),
  y: checked(type, "y", y),
});

function readParent(type: string, value: StoredValue | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (!is(string(), value) || value === "" || new TextEncoder().encode(value).length > 64) {
    throw new Invalid(
      "parent",
      `parent of ${type} must be a node id of at most 64 bytes, or null.`,
    );
  }

  return value;
}

function writeCreate(type: AnyNode, given: object, at: At | undefined): Array<Field> {
  const { fields, defaults } = type["~definition"];
  const all = { ...Object.fromEntries(defaults), ...withoutUndefined(given) };
  const missing = [...fields.keys()].find((name) => !Object.hasOwn(all, name));

  if (missing !== undefined) {
    throw new Invalid(missing, `A new ${type.name} needs ${missing}.`);
  }

  return [...writeFields(type, all), ...writeSize(type, at)];
}

type Current = {
  readonly parentId: string;
  readonly point: PartsPoint;
  readonly seen: PartsPoint;
  readonly order: Uint8Array;
};

const top: PartsPoint = { x: 0, y: 0 };
const topState: Current = { parentId: "", point: top, seen: top, order: onCanvas.order };

const seenBy = ({ seen }: Extract<Change, { kind: "move" }>): PartsPoint => ({
  x: inParts(seen.x),
  y: inParts(seen.y),
});

const add = (one: PartsPoint, other: PartsPoint): PartsPoint => ({
  x: one.x + other.x,
  y: one.y + other.y,
});

const setField = (id: string, field: Field): SavedChange => ({
  seenUpTo: 0,
  kind: { case: "setField", value: { objectId: id, field } },
});

function write(
  type: AnyNode,
  change: Change,
  id: string,
  key: Uint8Array | undefined,
  current: Current,
  placeOf: (id: string) => PartsPoint,
): [Array<SavedChange>, Current] {
  switch (change.kind) {
    case "create": {
      const at = change.at;
      const parentId = readParent(type.name, at === undefined ? undefined : at.parent);
      const parent = placeOf(parentId);

      const point = checkedPoint(
        type.name,
        checkPart(type.name, "x", at?.x === undefined ? 0 : at.x) - parent.x,
        checkPart(type.name, "y", at?.y === undefined ? 0 : at.y) - parent.y,
      );

      const next = { parentId, point, seen: add(parent, point), order: key ?? onCanvas.order };

      const value = {
        objectId: id,
        type: type.name,
        place: { parentId, order: next.order },
        point,
        fields: writeCreate(type, change.fields, change.at),
      };

      return [[{ seenUpTo: 0, kind: { case: "create", value } }], next];
    }

    case "update":
      return [writeFields(type, change.fields).map((each) => setField(id, each)), current];

    case "move": {
      const named = withoutUndefined(change.to);
      const parts = change.to;
      const unknown = Object.keys(named).find((name) => !isPlaceName(name) && name !== "parent");

      if (unknown !== undefined) {
        throw new Invalid(
          unknown,
          `A move of ${type.name} has no ${unknown}. It takes ${[...placeNames, "parent"].join(", ")}.`,
        );
      }

      const sizes = writeSize(type, change.to)
        .filter(({ name }) => Object.hasOwn(named, name))
        .map((each) => setField(id, each));

      const newParent =
        parts.parent === undefined ? current.parentId : readParent(type.name, parts.parent);

      const parentChanged = newParent !== current.parentId;
      const parent = placeOf(newParent);
      const hasX = "x" in parts && parts.x !== undefined;
      const hasY = "y" in parts && parts.y !== undefined;

      const given = current.parentId === "" ? seenBy(change) : current.point;

      const x = hasX
        ? checkPart(type.name, "x", parts.x) - parent.x
        : parentChanged
          ? current.seen.x - parent.x
          : given.x;

      const y = hasY
        ? checkPart(type.name, "y", parts.y) - parent.y
        : parentChanged
          ? current.seen.y - parent.y
          : given.y;

      if (!hasX && !hasY && !parentChanged) {
        return [sizes, current];
      }

      const point = checkedPoint(type.name, x, y);
      const next = { ...current, parentId: newParent, point, seen: add(parent, point) };
      const from = { parentId: current.parentId };

      const placeChange: SavedChange = parentChanged
        ? {
            seenUpTo: 0,
            kind: {
              case: "move",
              value: {
                objectId: id,
                from,
                place: { parentId: newParent, order: current.order },
                point,
              },
            },
          }
        : { seenUpTo: 0, kind: { case: "setPoint", value: { objectId: id, from, point } } };

      return [[placeChange, ...sizes], next];
    }

    case "remove":
      return [
        [
          {
            seenUpTo: 0,
            kind: { case: "delete", value: { objectId: id, from: { parentId: current.parentId } } },
          },
        ],
        current,
      ];
  }
}

function requireSendable(changes: ReadonlyArray<SavedChange>): void {
  if (encodeEditContent({ run: 0, countsIn: "", ...largestName, changes }).ok) {
    return;
  }

  for (const { kind } of changes) {
    const fields =
      kind.case === "create"
        ? kind.value.fields
        : kind.case === "setField"
          ? [kind.value.field]
          : [];

    for (const each of fields) {
      const alone = encodeEditContent({
        run: 0,
        countsIn: "",
        ...largestName,
        changes: [
          { seenUpTo: 0, kind: { case: "setField", value: { objectId: "any", field: each } } },
        ],
      });

      if (!alone.ok) {
        throw new Invalid(each.name, `${each.name} is too long, or it is no valid text.`);
      }
    }
  }

  throw new Invalid("", "These changes are too large for one edit. Save them in smaller steps.");
}

/**
 * The changes in the form that a canvas saves, with the id of the node of each one, in order. A
 * wrong value is an answer, so that `edit` can give it as `invalid`. Each create takes one id
 * and, when given, one order key. With equal keys the node ids decide their order.
 */
export function writeChanges<C extends AnyCanvas>(
  canvas: C,
  changes: ReadonlyArray<ChangeFor<C>>,
  newId: () => string,
  newOrder?: () => Uint8Array,
  objects?: PlacedObjects,
): Written {
  try {
    const planned = changes.map((change: Change) => {
      const type = typeIn(canvas, change.type);

      if (type === undefined) {
        throw new Invalid(
          "type",
          `${canvas.name} has no ${change.type} nodes. Add that type to nodes in defineCanvas.`,
        );
      }

      return {
        change,
        type,
        id: change.kind === "create" ? newId() : change.node,
        key: change.kind === "create" && newOrder ? Uint8Array.from(newOrder()) : undefined,
      };
    });

    const byId = new Map<string, Array<number>>();

    for (const [index, { id }] of planned.entries()) {
      const list = byId.get(id) ?? [];
      byId.set(id, list);
      list.push(index);
    }

    const states = new Map<string, Current | null>();
    const written: Array<Array<SavedChange>> = planned.map(() => []);

    const visit = (id: string): Current => {
      if (states.has(id)) {
        return states.get(id) ?? topState;
      }

      states.set(id, null);
      const object = objects?.get(id);
      const list = byId.get(id) ?? [];
      const first = planned[list[0] ?? -1]?.change;

      let state: Current =
        object !== undefined
          ? {
              parentId: object.place.parentId,
              point: object.point,
              seen: canvasPoint(object, objects),
              order: object.place.order ?? onCanvas.order,
            }
          : first?.kind === "move"
            ? { ...topState, point: seenBy(first), seen: seenBy(first) }
            : topState;

      for (const index of list) {
        const item = planned[index];

        if (item === undefined) {
          continue;
        }

        const [nextChanges, next] = write(item.type, item.change, id, item.key, state, placeOf);

        written[index] = nextChanges;
        state = next;
      }

      states.set(id, state);

      return state;
    };

    const placeOf = (id: string): PartsPoint => {
      const passed = new Set<string>();
      let at = top;

      for (let next = id; next !== "" && !passed.has(next); next = visit(next).parentId) {
        passed.add(next);
        at = add(at, visit(next).point);
      }

      return at;
    };

    planned.forEach(({ id }) => visit(id));

    const all = written.flat();

    if (all.length === 0) {
      throw new Invalid("", "There is nothing to save.");
    }

    requireSendable(all);

    return { tag: "changes", changes: all, ids: planned.map(({ id }) => id) };
  } catch (error) {
    if (is(instance(Invalid), error)) {
      return { tag: "invalid", field: error.field, message: error.message };
    }

    throw error;
  }
}

export type ReadableChange = {
  readonly kind: "create" | "update" | "remove";
  readonly node: string;
  /** `undefined` when nobody knows it any more, because the node is gone. */
  readonly type: string | undefined;
  readonly fields: Readonly<Record<string, StoredValue>>;
};

/**
 * A change of an edit in the words of the app, for a sentence about it. It never throws. A field
 * with a value that no app can write is left out.
 */
export function readChange(
  canvas: AnyCanvas,
  { kind }: SavedChange,
  type: string | undefined,
  objects?: PlacedObjects,
): ReadableChange {
  const read = (fields: ReadonlyArray<Field>, of: string | undefined) => {
    const isOurs = of === undefined || typeIn(canvas, of) !== undefined;

    return Object.fromEntries(
      fields.flatMap(({ name, value }) => {
        const stored = readValue(value);

        return stored === undefined ? [] : [[name, isOurs ? inPixels(name, stored) : stored]];
      }),
    );
  };

  const pointOnCanvas = (point: Point, parentId: string) => {
    const parent = objects?.get(parentId);
    const at = parent === undefined ? top : canvasPoint(parent, objects);

    return pointInPixels({ x: point.x + at.x, y: point.y + at.y });
  };

  switch (kind.case) {
    case "create": {
      const { objectId: node, type: created, fields, point, place } = kind.value;

      return {
        ...{ kind: "create", node, type: created },
        fields: { ...pointOnCanvas(point, place.parentId), ...read(fields, created) },
      };
    }

    case "setField": {
      const { objectId: node, field } = kind.value;

      return { kind: "update", node, type, fields: read([field], type) };
    }

    case "setPoint": {
      const { objectId: node, point, from } = kind.value;

      return { kind: "update", node, type, fields: pointOnCanvas(point, from.parentId) };
    }

    case "move": {
      const { objectId: node, point, place } = kind.value;

      return { kind: "update", node, type, fields: pointOnCanvas(point, place.parentId) };
    }

    case "setOrder":
      return { kind: "update", node: kind.value.objectId, type, fields: {} };
    case "delete":
      return { kind: "remove", node: kind.value.objectId, type, fields: {} };
    case "unknown":
      return { kind: "update", node: "", type, fields: {} };
  }
}

const probes: ReadonlyArray<StoredValue> = [
  ...["a", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, ""],
  "a".repeat(100_000),
];

function problemOf(schema: FieldSchema, value: StoredValue): string | undefined {
  try {
    return findProblem(schema, value);
  } catch {
    return undefined;
  }
}

const rulesOf = (schema: FieldSchema): string => {
  const said = probes.flatMap((value) => problemOf(schema, value) ?? []);

  return [
    [...new Set(said)].join(", ") || "takes any value",
    ...(problemOf(schema, null) === undefined ? ["or null"] : []),
  ].join(" ");
};

/** One line for each field of this type, for somebody who does not have the definition. */
export const describeFields = ({ "~definition": { fields, defaults } }: AnyNode) =>
  [...fields].map(([name, schema]) => ({
    ...{ name, rules: rulesOf(schema), hasDefault: defaults.has(name) },
  }));
