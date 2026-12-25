/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "an edit takes the waiting drag out",
  "the entry of a drag ends it",
  "an entry from before the drag does not end it",
  "a drag without news ends",
] as const;

export type Guard = (typeof guards)[number];

/** What Ann does, in this order. `drop` ends the drag with an edit, and `let go` without one. */
export type Act = "drag" | "drop" | "let go";

export interface Config {
  readonly acts: ReadonlyArray<Act>;
  /** The numbers of the drops that the server refuses. */
  readonly refused: ReadonlyArray<number>;
  readonly canLeave: boolean;
  /** Every drag goes out, and not only the newest one of a round. */
  readonly sendsAll: boolean;
  /** A reader that still lacks an entry gets drags too. */
  readonly showsToLate: boolean;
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

export type Message = Drag | Edit;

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
    readonly drags: ReadonlyArray<Drag>;
    readonly open: ReadonlyArray<Edit>;
    /** Stored, and not sent to Bo yet. */
    readonly stored: ReadonlyArray<Edit>;
  };
  readonly toBo: ReadonlyArray<Message>;
  readonly bo: {
    readonly stored: number;
    readonly drag: { readonly place: number; readonly next: number } | null;
    /** The newest place that he has seen. A drag that ended without a drop starts it again. */
    readonly seen: number;
  };
  readonly slips: ReadonlyArray<Slip>;
}

export const start: State = {
  ann: { acts: 0, place: 0, nextEdit: 1, isHere: true },
  toServer: [],
  server: { drags: [], open: [], stored: [] },
  toBo: [],
  bo: { stored: 0, drag: null, seen: 0 },
  slips: [],
};
