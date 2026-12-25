/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "an edit takes out what waits",
  "the entry of a drag ends it",
  "an entry from before the drag does not end it",
  "an end waits for the drop",
  "a refused drop ends its drag",
  "the drags of a page that leaves end",
  "a reader that missed a round starts again",
  "a new connection begins without drags",
] as const;

export type Guard = (typeof guards)[number];

/** What Ann does, in this order. `drop` ends the drag with an edit, and `let go` without one. */
export type Act = "drag" | "drop" | "let go";

export interface Config {
  readonly acts: ReadonlyArray<Act>;
  /** The numbers of the drops that the server refuses. */
  readonly refused: ReadonlyArray<number>;
  readonly canLeave: boolean;
  /** How often Bo loses his connection. */
  readonly drop: number;
  readonly without: ReadonlySet<Guard>;
}

/** `next` is the number of Ann's next edit. The place is null when she let go. */
export interface Drag {
  readonly tag: "drag";
  readonly place: number | null;
  readonly next: number;
}

export interface Edit {
  readonly tag: "edit";
  readonly number: number;
  readonly place: number;
}

export type Message = Drag | Edit | { readonly tag: "gone" };

/** `all over` ends every drag that Bo knows. */
export type ToBo = Drag | Edit | { readonly tag: "all over" };

export type Slip = "Bo sees an older place again";

export interface State {
  readonly ann: {
    readonly acts: number;
    readonly place: number;
    readonly nextEdit: number;
    readonly isHere: boolean;
  };
  readonly toServer: ReadonlyArray<Message>;
  readonly server: {
    /** The newest place that waits for a round, or the end. */
    readonly waits: Drag | null;
    /** Somebody was told of the drag, and nobody of its end. */
    readonly isShown: boolean;
    readonly open: ReadonlyArray<Edit>;
    /** Stored, and not sent to Bo yet. */
    readonly stored: ReadonlyArray<Edit>;
    readonly hasMissed: boolean;
    /** The next number that Ann can give an edit, as far as the server knows. */
    readonly next: number;
  };
  readonly toBo: ReadonlyArray<ToBo>;
  readonly bo: {
    readonly stored: number;
    readonly drag: { readonly place: number; readonly next: number } | null;
    /** The newest place that he has seen. A drag that ended without a drop starts it again. */
    readonly seen: number;
  };
  readonly drop: number;
  readonly slips: ReadonlyArray<Slip>;
}

export const startOf = ({ drop }: Config): State => ({
  ann: { acts: 0, place: 0, nextEdit: 1, isHere: true },
  toServer: [],
  server: { waits: null, isShown: false, open: [], stored: [], hasMissed: false, next: 1 },
  toBo: [],
  bo: { stored: 0, drag: null, seen: 0 },
  drop,
  slips: [],
});
