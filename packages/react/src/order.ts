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
      placed = open.canvas.nodes
        .flatMap((type, at) => (now[at] ?? []).map((node) => ({ type, node })))
        .toSorted(({ node: one }, { node: other }) => one.y - other.y || one.x - other.x);
    }

    return placed;
  };
}
