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

type SavedObjects = { readonly get: (id: string) => SavedObject | undefined };

const objectOf = (objects: SavedObjects | undefined, id: string): SavedObject | undefined =>
  objects?.get(id);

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

const parentIdOf = (object: Pick<SavedObject, "place">): string => object.place.parentId;

function canvasPoint(object: SavedObject, objects?: SavedObjects): PartsPoint {
  let x = object.point.x;
  let y = object.point.y;
  let parentId = parentIdOf(object);
  const seen = new Set<string>();

  while (parentId !== "" && objects !== undefined && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = objectOf(objects, parentId);

    if (parent === undefined) {
      break;
    }

    x += parent.point.x;
    y += parent.point.y;
    parentId = parentIdOf(parent);
  }

  return { x, y };
}

function parentPoint(objects: SavedObjects | undefined, parentId: string): PartsPoint {
  if (parentId === "" || objects === undefined) {
    return { x: 0, y: 0 };
  }

  const parent = objectOf(objects, parentId);

  return parent === undefined ? { x: 0, y: 0 } : canvasPoint(parent, objects);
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
  objects?: SavedObjects,
): AnyNodeOf<C> | undefined {
  const type = typeIn(canvas, object.type);

  if (type === undefined) {
    return undefined;
  }

  const { fields, defaults } = type["~definition"];

  const saved = object.fields
    .filter(({ name }) => fields.has(name) || isSizeName(name))
    .map(({ name, value }) => [name, readValue(value)] as const);

  const parentId = parentIdOf(object);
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

  if (!is(string(), value) || value === "") {
    throw new Invalid("parent", `parent of ${type} must be a node id or null.`);
  }

  if (new TextEncoder().encode(value).length > 64) {
    throw new Invalid("parent", `parent of ${type} is too long.`);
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
  readonly order: Uint8Array;
};

const top: PartsPoint = { x: 0, y: 0 };
const fallbackCurrent: Current = { parentId: "", point: top, order: onCanvas.order };

type MovePartsInput = {
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly parent?: NodeId | null;
};

function moveParts(
  type: string,
  current: Current,
  parts: MovePartsInput,
  finalCanvas: (id: string) => PartsPoint,
): Current {
  const hasParent = parts.parent !== undefined;
  const newParent = hasParent ? readParent(type, parts.parent) : current.parentId;
  const parentChanged = newParent !== current.parentId;
  const parent = newParent === "" ? top : finalCanvas(newParent);
  const oldParent = current.parentId === "" ? top : finalCanvas(current.parentId);
  const hasX = parts.x !== undefined;
  const hasY = parts.y !== undefined;

  const x = hasX
    ? checkPart(type, "x", parts.x) - parent.x
    : parentChanged
      ? oldParent.x + current.point.x - parent.x
      : current.point.x;

  const y = hasY
    ? checkPart(type, "y", parts.y) - parent.y
    : parentChanged
      ? oldParent.y + current.point.y - parent.y
      : current.point.y;

  return { parentId: newParent, point: { x, y }, order: current.order };
}

function nextOf(
  type: string,
  current: Current,
  change: Change,
  key: Uint8Array | undefined,
  finalCanvas: (id: string) => PartsPoint,
): Current {
  if (change.kind === "create") {
    const at = change.at;
    const parentId = readParent(type, at === undefined ? undefined : at.parent);
    const parent = parentId === "" ? top : finalCanvas(parentId);

    return {
      parentId,
      point: {
        x: checkPart(type, "x", at?.x === undefined ? 0 : at.x) - parent.x,
        y: checkPart(type, "y", at?.y === undefined ? 0 : at.y) - parent.y,
      },
      order: key ?? onCanvas.order,
    };
  }

  return change.kind === "move" ? moveParts(type, current, change.to, finalCanvas) : current;
}

const setField = (id: string, field: Field): SavedChange => ({
  seenUpTo: 0,
  kind: { case: "setField", value: { objectId: id, field } },
});

function write(
  type: AnyNode,
  change: Change,
  id: string,
  order: Uint8Array | undefined,
  current: Current | undefined,
  finalCanvas: (id: string) => PartsPoint,
): [Array<SavedChange>, Current | undefined] {
  switch (change.kind) {
    case "create": {
      const next = nextOf(type.name, fallbackCurrent, change, order, finalCanvas);
      const point = checkedPoint(type.name, next.point.x, next.point.y);

      const value = {
        objectId: id,
        type: type.name,
        place: { parentId: next.parentId, order: next.order },
        point,
        fields: writeCreate(type, change.fields, change.at),
      };

      return [[{ seenUpTo: 0, kind: { case: "create", value } }], { ...next, point }];
    }

    case "update":
      return [writeFields(type, change.fields).map((each) => setField(id, each)), current];

    case "move": {
      const named = withoutUndefined(change.to);
      const parts: MovePartsInput = change.to;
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

      const before = current ?? {
        parentId: "",
        point: { x: inParts(change.seen.x), y: inParts(change.seen.y) },
        order: onCanvas.order,
      };

      const next = moveParts(type.name, before, parts, finalCanvas);
      const parentChanged = next.parentId !== before.parentId;

      if (parts.x === undefined && parts.y === undefined && !parentChanged) {
        return [sizes, current];
      }

      const point = checkedPoint(type.name, next.point.x, next.point.y);

      const placeChange: SavedChange = parentChanged
        ? {
            seenUpTo: 0,
            kind: {
              case: "move",
              value: {
                objectId: id,
                from: { parentId: before.parentId },
                place: { parentId: next.parentId, order: before.order },
                point,
              },
            },
          }
        : {
            seenUpTo: 0,
            kind: {
              case: "setPoint",
              value: { objectId: id, from: { parentId: before.parentId }, point },
            },
          };

      return [[placeChange, ...sizes], { ...next, point }];
    }

    case "remove":
      return [
        [
          {
            seenUpTo: 0,
            kind: {
              case: "delete",
              value: { objectId: id, from: { parentId: current?.parentId ?? "" } },
            },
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
  objects?: SavedObjects,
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

      const id = change.kind === "create" ? newId() : change.node;
      const key = change.kind === "create" && newOrder ? Uint8Array.from(newOrder()) : undefined;

      return { change, type, id, key };
    });

    const initialOf = (id: string): Current | undefined => {
      const object = objectOf(objects, id);

      if (object === undefined) {
        return undefined;
      }

      return {
        parentId: parentIdOf(object),
        point: { x: object.point.x, y: object.point.y },
        order: object.place?.order ?? onCanvas.order,
      };
    };

    const grouped = new Map<string, Array<(typeof planned)[number]>>();

    for (const item of planned) {
      grouped.set(item.id, [...(grouped.get(item.id) ?? []), item]);
    }

    const finalStates = new Map<string, Current | null>();
    const canvasCache = new Map<string, PartsPoint>();
    const visitingState = new Set<string>();
    const visitingCanvas = new Set<string>();

    const oldCanvas = (id: string): PartsPoint => {
      const object = objectOf(objects, id);

      return object === undefined ? top : canvasPoint(object, objects);
    };

    const finalState = (id: string): Current | null => {
      const known = finalStates.get(id);

      if (known !== undefined) {
        return known;
      }

      if (visitingState.has(id)) {
        return null;
      }

      visitingState.add(id);
      const list = grouped.get(id);
      let current = initialOf(id);

      if (list === undefined) {
        finalStates.set(id, current ?? null);
      } else {
        const first = list[0]?.change;

        current ??=
          first?.kind === "move"
            ? {
                parentId: "",
                point: {
                  x: inParts(first.seen.x),
                  y: inParts(first.seen.y),
                },
                order: onCanvas.order,
              }
            : { ...fallbackCurrent };

        for (const { change, type, key } of list) {
          current = nextOf(type.name, current, change, key, finalCanvas);
        }

        finalStates.set(id, current);
      }

      visitingState.delete(id);

      return current ?? null;
    };

    const finalCanvas = (id: string): PartsPoint => {
      if (id === "") {
        return top;
      }

      const known = canvasCache.get(id);

      if (known !== undefined) {
        return known;
      }

      if (visitingCanvas.has(id)) {
        return oldCanvas(id);
      }

      visitingCanvas.add(id);
      const state = finalState(id);
      const parent = state === null || state.parentId === "" ? top : finalCanvas(state.parentId);

      const point =
        state === null ? top : { x: parent.x + state.point.x, y: parent.y + state.point.y };

      visitingCanvas.delete(id);
      canvasCache.set(id, point);

      return point;
    };

    const currents = new Map<string, Current>();

    const written = planned.map(({ change, type, id, key }) => {
      const [changes, next] = write(
        type,
        change,
        id,
        key,
        currents.get(id) ?? initialOf(id),
        finalCanvas,
      );

      if (next !== undefined) {
        currents.set(id, next);
      }

      return { id, changes };
    });

    const all = written.flatMap((each) => each.changes);

    if (all.length === 0) {
      throw new Invalid("", "There is nothing to save.");
    }

    requireSendable(all);

    return { tag: "changes", changes: all, ids: written.map(({ id }) => id) };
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
  objects?: SavedObjects,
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
    const parent = parentPoint(objects, parentId);

    return pointInPixels({ x: point.x + parent.x, y: point.y + parent.y });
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
