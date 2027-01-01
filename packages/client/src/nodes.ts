import {
  type AnyCanvas,
  type AnyNode,
  type AnyNodeOf,
  type NodeOf,
  type NodesIn,
  readNode,
} from "@sanguine.build/core/define";

import type { OpenCanvas } from "./canvas.ts";
import type { WrittenObject } from "./client.ts";

type Lookup = { readonly get: (id: string) => WrittenObject | undefined };

export type Nodes<C extends AnyCanvas> = Pick<OpenCanvas<C>, "get" | "list" | "leftOut"> & {
  readonly find: (id: string) => AnyNodeOf<C> | undefined;
  readonly read: (object: WrittenObject, objects?: Lookup) => AnyNodeOf<C> | undefined;
  /** Reads these objects again. All answers change together, and only here. */
  readonly follow: (objects: ReadonlyMap<string, WrittenObject>, ids: Iterable<string>) => void;
};

export type Listed = {
  readonly type: string;
  readonly nodes: ReadonlyArray<{ readonly type: string }>;
};

export const isOf = <N extends AnyNode, Node extends { readonly type: string }>(
  type: N,
  node: Node,
): node is Node & NodeOf<N> => node.type === type.name;

export const isListOf = <N extends AnyNode>(
  type: N,
  list: Listed,
): list is { readonly type: string; readonly nodes: ReadonlyArray<NodeOf<N>> } =>
  list.type === type.name;

const areSame = (one: object, other: object): boolean => {
  const [before, after] = [Object.entries(one), new Map(Object.entries(other))];

  return (
    before.length === after.size &&
    before.every(([name, value]) => after.has(name) && Object.is(after.get(name), value))
  );
};

/** The nodes that several agents get. They are frozen, so nobody can write into one. */
export type SharedNodes<C extends AnyCanvas> = WeakMap<
  WrittenObject,
  { readonly node: AnyNodeOf<C> | undefined; readonly at?: string }
>;

const parentOf = (object: WrittenObject): string => object.place.parentId;

function atOf(object: WrittenObject, find: Lookup): string {
  let x = object.point.x;
  let y = object.point.y;
  let parentId = parentOf(object);
  const met = new Set<string>();

  while (parentId !== "" && !met.has(parentId)) {
    met.add(parentId);

    const parent = find.get(parentId);

    if (parent === undefined) {
      break;
    }

    x += parent.point.x;
    y += parent.point.y;
    parentId = parent.place.parentId;
  }

  return `${x}:${y}`;
}

export function newNodes<C extends AnyCanvas>(canvas: C, nodeOf?: SharedNodes<C>): Nodes<C> {
  const seen = new Map<string, { object: WrittenObject; node: AnyNodeOf<C> | undefined }>();
  const lists = new Map<string, Listed>();
  const children = new Map<string, Set<string>>();
  let objects: ReadonlyMap<string, WrittenObject> = new Map();
  const lookup: Lookup = { get: (id) => objects.get(id) };

  function read(object: WrittenObject, find: Lookup = lookup): AnyNodeOf<C> | undefined {
    if (nodeOf === undefined) {
      return readNode(canvas, object, find);
    }

    const at = parentOf(object) === "" ? undefined : atOf(object, find);
    const known = nodeOf.get(object);

    if (known !== undefined && known.at === at) {
      return known.node;
    }

    const node = readNode(canvas, object, find);

    Object.freeze(node);
    nodeOf.set(object, at === undefined ? { node } : { node, at });

    return node;
  }

  function listAll<N extends NodesIn<C>>(type: N): ReadonlyArray<NodeOf<N>> {
    const known = lists.get(type.name);

    if (known !== undefined && isListOf(type, known)) {
      return known.nodes;
    }

    const nodes = [...seen.values()].flatMap(({ node }) =>
      node !== undefined && isOf(type, node) ? [node] : [],
    );

    lists.set(type.name, {
      type: type.name,
      nodes: nodeOf === undefined ? nodes : Object.freeze(nodes),
    });

    return nodes;
  }

  return {
    get: (type, id) => {
      const node = seen.get(id)?.node;

      return node !== undefined && isOf(type, node) ? node : undefined;
    },
    list: (type, where) => (where === undefined ? listAll(type) : listAll(type).filter(where)),
    leftOut: (type) =>
      [...seen.values()].filter(
        ({ object, node }) =>
          node === undefined && (type === undefined || object.type === type.name),
      ).length,
    find: (id) => seen.get(id)?.node,
    read,
    follow: (nextObjects, ids) => {
      objects = nextObjects;
      const changed = [...ids];
      const roots: Array<string> = [];

      for (const id of changed) {
        const before = seen.get(id);
        const object = nextObjects.get(id);
        const oldParent = before === undefined ? "" : parentOf(before.object);
        const newParent = object === undefined ? "" : parentOf(object);

        if (oldParent !== newParent) {
          if (oldParent !== "") {
            const kids = children.get(oldParent);

            kids?.delete(id);

            if (kids?.size === 0) {
              children.delete(oldParent);
            }
          }

          if (newParent !== "") {
            const kids = children.get(newParent) ?? new Set<string>();

            kids.add(id);
            children.set(newParent, kids);
          }
        }

        if (
          object !== undefined &&
          (before === undefined ||
            oldParent !== newParent ||
            before.object.point.x !== object.point.x ||
            before.object.point.y !== object.point.y)
        ) {
          roots.push(id);
        }
      }

      const targets = new Set(changed);
      const queue = [...roots];

      while (queue.length > 0) {
        const id = queue.pop();

        if (id === undefined) {
          continue;
        }

        for (const child of children.get(id) ?? []) {
          if (!targets.has(child)) {
            targets.add(child);
            queue.push(child);
          }
        }
      }

      for (const id of targets) {
        const before = seen.get(id);
        const object = nextObjects.get(id);
        const fresh = object === undefined ? undefined : read(object);
        const old = before?.node;
        const node = old !== undefined && fresh !== undefined && areSame(old, fresh) ? old : fresh;

        if (object === undefined) {
          seen.delete(id);
        } else {
          seen.set(id, { object, node });
        }

        if (node !== old) {
          if (old !== undefined) {
            lists.delete(old.type);
          }

          if (node !== undefined) {
            lists.delete(node.type);
          }
        }
      }
    },
  };
}
