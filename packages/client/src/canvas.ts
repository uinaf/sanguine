import type {
  AnyCanvas,
  Change,
  KnownChanges,
  NodeId,
  NodeOf,
  NodesIn,
  OneOrMore,
  ResultsOf,
} from "@sanguine.build/core/define";

export type Code =
  | "invalid"
  | "missing"
  | "too_large"
  | "canvas_full"
  | "changed"
  | "crashed"
  | "unavailable"
  | "too_many_unsaved"
  | "other";

/**
 * `next` says what a person can do now. `id` finds the edit in the list of unsaved work. It is null
 * when that list is full: then only you still have what you asked for.
 */
export type EditResult<Nodes> =
  | { readonly status: "saved"; readonly nodes: Nodes }
  | {
      readonly status: "refused";
      readonly id: string | null;
      readonly code: Code;
      readonly message: string;
      readonly next: string;
    }
  | {
      readonly status: "undecided";
      readonly id: string;
      readonly message: string;
      readonly next: string;
    };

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
  /**
   * Shows the changes at once, and answers when the server has saved or refused them. Without a
   * network that can take hours, so do not wait for it in a click. All changes are saved, or none.
   */
  edit<const Changes extends OneOrMore<Change>>(
    changes: Changes & KnownChanges<C, Changes>,
  ): Promise<EditResult<ResultsOf<Changes>>>;
}
