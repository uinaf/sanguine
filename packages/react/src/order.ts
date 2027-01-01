import type { AnyNode, NodeOf } from "@sanguine.build/core/define";

import type { Opened } from "./hooks.ts";

export type Placed = { readonly type: AnyNode; readonly node: NodeOf<AnyNode> };

/**
 * Gives all nodes from top to bottom and from left to right, because Tab and a screen reader go
 * through the page in that order. It stays the same value until a node changes.
 */
export function newOrder(open: Opened): () => ReadonlyArray<Placed> {
  let lists: ReadonlyArray<ReadonlyArray<NodeOf<AnyNode>>> = [];
  let placed: ReadonlyArray<Placed> = [];

  return () => {
    const now = open.canvas.nodes.map((type) => open.list(type));

    if (now.some((list, at) => list !== lists[at])) {
      lists = now;

      const all = open.canvas.nodes.flatMap((type, at) =>
        (now[at] ?? []).map((node) => ({ type, node })),
      );

      const byPlace = (one: Placed, other: Placed) =>
        one.node.y - other.node.y || one.node.x - other.node.x;

      if (!all.some(({ node }) => node.parent !== null)) {
        placed = all.toSorted(byPlace);
      } else {
        const ids = new Set(all.map(({ node }) => node.id));
        const children = new Map<string, Array<Placed>>();
        const roots: Array<Placed> = [];

        for (const entry of all) {
          const parent = entry.node.parent;

          if (parent === null || !ids.has(parent)) {
            roots.push(entry);
          } else {
            const list = children.get(parent);

            if (list === undefined) {
              children.set(parent, [entry]);
            } else {
              list.push(entry);
            }
          }
        }

        const ordered: Array<Placed> = [];

        const add = (entry: Placed): void => {
          ordered.push(entry);

          for (const child of (children.get(entry.node.id) ?? []).toSorted(byPlace)) {
            add(child);
          }
        };

        for (const root of roots.toSorted(byPlace)) {
          add(root);
        }

        placed = ordered;
      }
    }

    return placed;
  };
}
