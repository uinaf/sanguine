import type { NodeId } from "./node.ts";

/** Pixels on the canvas. The size of the type counts when none is given. */
export type At = {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly parent?: NodeId | null;
};

type Parts = Required<Omit<At, "parent">>;

/**
 * Pixels on the canvas. At least one part, and the others stay as they are. `x` and `y` are saved
 * together: with only one of them, the other one is what the given node has, or its present place in
 * its parent. With only `parent`, the node keeps its place on the canvas.
 */
export type MoveTo =
  | ({
      readonly parent?: NodeId | null;
    } & {
      readonly [Part in keyof Parts]: Pick<Parts, Part> & Partial<Omit<Parts, Part>>;
    }[keyof Parts])
  | { readonly parent: NodeId | null };

type What =
  | { readonly kind: "create"; readonly fields: object; readonly at: At | undefined }
  | { readonly kind: "update"; readonly node: string; readonly fields: object }
  | {
      readonly kind: "move";
      readonly node: string;
      readonly seen: Pick<At, "x" | "y">;
      readonly to: MoveTo;
    }
  | { readonly kind: "remove"; readonly node: string };

/**
 * Says what should change. It has no identity: the same value saved twice is two edits, and a
 * `create` then makes two nodes.
 */
export type Change<Type extends string = string, Result = unknown> = What & {
  readonly type: Type;
  /** Only for the types. No value has it. */
  readonly "~result"?: Result;
};

export type OneOrMore<T> = T | ReadonlyArray<T>;

type ResultOf<C> = C extends Change<string, infer Result> ? Result : never;

/** The nodes that a saved edit gives back, in the order of its changes. */
export type ResultsOf<Changes> =
  Changes extends ReadonlyArray<unknown>
    ? { readonly [I in keyof Changes]: ResultOf<Changes[I]> }
    : readonly [ResultOf<Changes>];
