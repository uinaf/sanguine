import type { AnyCanvas, NodeId, NodeOf, NodesIn } from "@sanguine.build/core/define";

/** One open canvas, in the words of its definition. */
export interface OpenCanvas<C extends AnyCanvas> extends AsyncDisposable {
  readonly canvas: C;
  readonly id: string;
  /** A node stays the same value until something of it changes. */
  get<N extends NodesIn<C>>(type: N, id: NodeId<N["name"]>): NodeOf<N> | undefined;
  /**
   * Without `where`, the list stays the same value until one of its nodes changes. The order says
   * nothing.
   */
  list<N extends NodesIn<C>>(
    type: N,
    where?: (node: NodeOf<N>) => boolean,
  ): ReadonlyArray<NodeOf<N>>;
  /** Saved nodes that do not fit the definition, so `list` and `get` do not show them. */
  leftOut(type?: NodesIn<C>): number;
}
