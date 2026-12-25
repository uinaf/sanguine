/** Pixels on the canvas. The size of the type counts when none is given. */
export type Place = {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
};

type What =
  | { readonly kind: "create"; readonly fields: object; readonly at: Place | undefined }
  | { readonly kind: "update"; readonly node: string; readonly fields: object }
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
