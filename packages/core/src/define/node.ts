import { largestName } from "../name.ts";
import { encodeEditContent } from "@sanguine.build/proto/v1";

import type { At, Change, MoveTo } from "./change.ts";
import {
  type FieldSchema,
  findProblem,
  type StoredFields,
  type StoredValue,
  type ValuesOf,
} from "./field.ts";

export type NodeId<Name extends string = string> = string & { readonly "~node": Name };

/** Lengths are stored as whole numbers of 1/64 pixel. */
export const partsOfAPixel = 64;

/** `x`, `y`, `width` and `height` are pixels. */
export const placeNames = ["x", "y", "width", "height"] as const;

/** The two of them that are saved as fields. */
export const sizeNames = ["width", "height"] as const;

/**
 * Where a new node lies until an app can say more: on the canvas itself, all with one key, so that
 * their ids sort them.
 */
export const onCanvas = { parentId: "", order: Uint8Array.of(0x80) };

const reserved = new Set<string>([
  ...["id", "type", "parent", "writers", "place", "point"],
  ...placeNames,
]);

export type ReservedName =
  | (typeof placeNames)[number]
  | ("id" | "type" | "parent" | "writers" | "place" | "point");

export type NodeValue<Name extends string, Fields extends object> = {
  readonly id: NodeId<Name>;
  readonly type: Name;
  readonly parent: NodeId | null;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
} & Readonly<Fields>;

/** What a node type needs at run time. Only this package reads it. */
export type Definition = {
  readonly fields: ReadonlyMap<string, FieldSchema>;
  readonly defaults: ReadonlyMap<string, StoredValue>;
  readonly label: string | undefined;
  readonly size: { readonly width: number; readonly height: number };
};

export interface AnyNode<Name extends string = string> {
  readonly kind: "node";
  readonly name: Name;
  readonly "~definition": Definition;
  /** Only for the types. No value has it. */
  readonly "~fields"?: object;
}

type FieldsOf<N extends AnyNode> = NonNullable<N["~fields"]>;

/** One node as an app sees it, such as `NodeOf<typeof Task>`. */
export type NodeOf<N extends AnyNode> = N extends AnyNode
  ? NodeValue<N["name"], FieldsOf<N>>
  : never;

export interface NodeType<
  Name extends string,
  Fields extends object,
  Create extends object = Fields,
> extends AnyNode<Name> {
  readonly "~fields"?: Fields;
  /** Without a place, the node gets the size of its type and stands at 0, 0. */
  readonly create: (fields: Create, at?: At) => Change<Name, NodeValue<Name, Fields>>;
  readonly update: (
    node: NodeValue<Name, Fields>,
    fields: Partial<Fields>,
  ) => Change<Name, NodeValue<Name, Fields>>;
  /** Gives the node another place, another size or both. */
  readonly move: (
    node: NodeValue<Name, Fields>,
    to: MoveTo,
  ) => Change<Name, NodeValue<Name, Fields>>;
  readonly remove: (node: NodeValue<Name, Fields>) => Change<Name, null>;
}

export type CheckedFields<Fields> = {
  readonly [K in keyof Fields]: K extends ReservedName
    ? `Every node already has its own ${K}. Give this field another name.`
    : Fields[K];
};

type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type WithDefaults<Fields, Defaulted extends keyof Fields> = Simplify<
  Omit<Fields, Defaulted> & Partial<Pick<Fields, Defaulted>>
>;

export interface NodeOptions<Fields, Defaulted extends keyof Fields> {
  /** Also what a saved node shows for a field that it does not have yet. */
  readonly defaults?: Pick<Fields, Defaulted>;
  /** The field that names a node in a sentence. */
  readonly label?: { [K in keyof Fields]: Fields[K] extends string ? K : never }[keyof Fields] &
    string;
  /** In pixels. The server needs it, because it cannot measure a card. */
  readonly size: { readonly width: number; readonly height: number };
}

const isSize = (length: number): boolean => {
  const stored = Math.round(length * partsOfAPixel);

  return Number.isSafeInteger(stored) && stored > 0;
};

const canBeSaved = (type: string, fields: ReadonlyArray<string>): boolean =>
  encodeEditContent({
    run: 0,
    countsIn: "",
    ...largestName,
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "create",
          value: {
            ...{ objectId: "any", type, place: onCanvas, point: { x: 0, y: 0 } },
            fields: fields.map((name) => ({
              name,
              value: { kind: { case: "flag", value: true } },
            })),
          },
        },
      },
    ],
  }).ok;

function requireFits(name: string, { fields, defaults, size }: Definition): void {
  const names = [...fields.keys()];
  const wrong = canBeSaved(name, []) ? names.find((field) => !canBeSaved(name, [field])) : name;

  if (wrong !== undefined) {
    throw new Error(`"${wrong}" cannot be a name. It is empty, too long, or no valid text.`);
  }

  if (!canBeSaved(name, [...names, ...sizeNames])) {
    throw new Error(`${name} has too many fields for one node.`);
  }

  for (const field of fields.keys()) {
    if (reserved.has(field)) {
      throw new Error(
        `Every node already has its own ${field}. Give this field of ${name} another name.`,
      );
    }
  }

  for (const [field, value] of defaults) {
    const schema = fields.get(field);
    const problem = schema === undefined ? "is no field" : findProblem(schema, value);

    if (problem !== undefined) {
      throw new Error(`The default for ${field} of ${name} ${problem}.`);
    }
  }

  if (!isSize(size.width) || !isSize(size.height)) {
    throw new Error(`The size of ${name} needs a width and a height of at least 1/64 pixel.`);
  }
}

/** A kind of node, with its fields and its size. */
export function defineNode<
  const Name extends string,
  const Fields extends StoredFields,
  Defaulted extends keyof ValuesOf<Fields> = never,
>(
  name: Name,
  options: { readonly fields: Fields & CheckedFields<Fields> } & NodeOptions<
    ValuesOf<Fields>,
    Defaulted
  >,
): NodeType<Name, ValuesOf<Fields>, WithDefaults<ValuesOf<Fields>, Defaulted>> {
  const definition: Definition = {
    fields: new Map(Object.entries<FieldSchema>(options.fields)),
    defaults: new Map(Object.entries<StoredValue>(options.defaults ?? {})),
    label: options.label,
    size: { width: options.size.width, height: options.size.height },
  };

  requireFits(name, definition);

  return {
    ...{ kind: "node", name, "~definition": definition },
    create: (fields, at) => ({ kind: "create", type: name, fields: { ...fields }, at }),
    update: ({ id }, fields) => ({ kind: "update", type: name, node: id, fields: { ...fields } }),
    move: ({ id, x, y }, to) => ({
      ...{ kind: "move", type: name, node: id },
      ...{ seen: { x, y }, to: { ...to } },
    }),
    remove: ({ id }) => ({ kind: "remove", type: name, node: id }),
  };
}
