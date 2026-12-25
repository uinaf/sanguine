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

export type Nodes<C extends AnyCanvas> = Pick<OpenCanvas<C>, "get" | "list" | "leftOut"> & {
  readonly find: (id: string) => AnyNodeOf<C> | undefined;
  /** Reads these objects again. All answers change together, and only here. */
  readonly follow: (objects: ReadonlyMap<string, WrittenObject>, ids: Iterable<string>) => void;
};

type Listed = { readonly type: string; readonly nodes: ReadonlyArray<{ readonly type: string }> };

const isOf = <N extends AnyNode, Node extends { readonly type: string }>(
  type: N,
  node: Node,
): node is Node & NodeOf<N> => node.type === type.name;

const isListOf = <N extends AnyNode>(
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

export function newNodes<C extends AnyCanvas>(canvas: C): Nodes<C> {
  const seen = new Map<string, { object: WrittenObject; node: AnyNodeOf<C> | undefined }>();
  const lists = new Map<string, Listed>();

  function listAll<N extends NodesIn<C>>(type: N): ReadonlyArray<NodeOf<N>> {
    const known = lists.get(type.name);

    if (known !== undefined && isListOf(type, known)) {
      return known.nodes;
    }

    const nodes = [...seen.values()].flatMap(({ node }) =>
      node !== undefined && isOf(type, node) ? [node] : [],
    );

    lists.set(type.name, { type: type.name, nodes });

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
    follow: (objects, ids) => {
      for (const id of ids) {
        const before = seen.get(id);
        const object = objects.get(id);

        if (object === before?.object) {
          continue;
        }

        const read = object === undefined ? undefined : readNode(canvas, object);
        const old = before?.node;
        const node = old !== undefined && read !== undefined && areSame(old, read) ? old : read;

        if (object === undefined) {
          seen.delete(id);
        } else {
          seen.set(id, { object, node });
        }

        for (const changed of [old, node]) {
          if (changed !== undefined && node !== old) {
            lists.delete(changed.type);
          }
        }
      }
    },
  };
}
