import type { Change } from "./change.ts";
import type { AnyNode, NodeOf } from "./node.ts";

export interface CanvasDefinition<Name extends string, Nodes extends AnyNode> {
  readonly kind: "canvas";
  readonly name: Name;
  readonly nodes: ReadonlyArray<Nodes>;
}

export type AnyCanvas = CanvasDefinition<string, AnyNode>;

export type NodesIn<C extends AnyCanvas> = C["nodes"][number];

export type NodeNames<C extends AnyCanvas> = NodesIn<C>["name"];

export type AnyNodeOf<C extends AnyCanvas> = NodeOf<NodesIn<C>>;

export type ChangeFor<C extends AnyCanvas> = Change<NodeNames<C>>;

type Known<C extends AnyCanvas, One> =
  One extends Change<infer Type>
    ? [Exclude<Type, NodeNames<C>>] extends [never]
      ? One
      : `${C["name"]} has no ${Exclude<Type, NodeNames<C>>} nodes. Add that type to nodes in defineCanvas.`
    : never;

/** The same changes, or a sentence in the place of one whose type the canvas does not have. */
export type KnownChanges<C extends AnyCanvas, Changes> =
  Changes extends ReadonlyArray<unknown>
    ? { readonly [I in keyof Changes]: Known<C, Changes[I]> }
    : Known<C, Changes>;

/** A canvas with the types of node that it can hold. The page and the server use the same one. */
export function defineCanvas<const Name extends string, Nodes extends AnyNode>(
  name: Name,
  { nodes }: { readonly nodes: ReadonlyArray<Nodes> },
): CanvasDefinition<Name, Nodes> {
  const names = nodes.map((node) => node.name);
  const twice = names.find((each, at) => names.indexOf(each) !== at);

  if (twice !== undefined) {
    throw new Error(`${name} has two types of node with the name ${twice}. Give one another name.`);
  }

  return { kind: "canvas", name, nodes: [...nodes] };
}
