/** Each guard is a proposed sentence for the rules, or something that Cloudflare has to do. A case takes some of them out. */
export const guards = [
  "the note is stored before the recovery is asked for",
  "the canvas is closed until it knows the note",
  "taking a note is one step",
  "the canvas keeps which note it took",
  "the count of the notes only grows",
  "the note keeps every history id",
  "the note keeps every attempt",
  "a mark in the canvas goes away with the recovery",
  "the mark names the attempt",
  "the canvas takes no edits from the mark on",
  "a recovery comes at the next start or never",
  "an old instance stores nothing before the first write of the new one",
  "an old instance stores nothing after the first write of the new one",
  "a commit compares the history",
  "a commit compares the head",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  /** The operator asks for a restore so many times. */
  readonly attempts: number;
  /** The canvas sends the note of one attempt so many times. */
  readonly sends: number;
  /** No more edits than this are saved. */
  readonly edits: number;
  readonly has: {
    /** An earlier instance can still run. */
    readonly old: boolean;
    /** The operator can also choose a later point than the first one. */
    readonly later: boolean;
  };
  readonly without: ReadonlySet<Guard>;
}

/** Everything in the object of the canvas. A recovery puts all of it back. */
export interface Storage {
  readonly history: number;
  readonly earlier: ReadonlyArray<number>;
  /** Each entry has its own number, so two entries at one position differ. */
  readonly log: ReadonlyArray<number>;
  /** The count of the notes when it took the last one. */
  readonly taken: number;
  /** The last attempt that began here. */
  readonly mark: number;
}

/** What the canvas sends to the other object. */
export interface Note {
  readonly attempt: number;
  readonly ids: ReadonlyArray<number>;
}

/** What the other object keeps. No recovery changes it. */
export interface Notes {
  readonly count: number;
  readonly ids: ReadonlyArray<number>;
  readonly attempts: ReadonlyArray<number>;
}

export type Phase =
  | { readonly tag: "closed" }
  | { readonly tag: "knows the note"; readonly notes: Notes }
  | { readonly tag: "took half"; readonly notes: Notes }
  | { readonly tag: "open" }
  | { readonly tag: "marked" }
  | {
      readonly tag: "sent";
      readonly note: Note;
      readonly isStored: boolean;
      readonly sends: number;
    }
  | { readonly tag: "noted" }
  | { readonly tag: "asked" };

/** An earlier instance. It remembers the canvas from before. */
export interface Old {
  readonly history: number;
  readonly head: number;
  /** It was in the middle of a restore, and goes on with it. */
  readonly restore: {
    readonly note: Note;
    readonly is: "not sent" | "on its way" | "stored";
    readonly point: Storage;
  } | null;
  /** A newer instance has written since. */
  readonly isPast: boolean;
}

export interface Operator {
  readonly attempt: number;
  readonly isWaiting: boolean;
  readonly point: Storage | null;
  /** The canvas went back for this attempt. It is the number of entries at the point. */
  readonly wentBackTo: number | null;
  /** An edit was saved after the canvas began with this attempt. */
  readonly hasNewEdit: boolean;
}

export interface Reader {
  readonly history: number;
  readonly seen: ReadonlyArray<number>;
}

export type RecoveryPromise =
  | "one history id has two logs"
  | "a reader does not find its history"
  | "a note that was taken counts again"
  | "the canvas goes back to another point than the operator asked"
  | "an edit is stored behind entries that it does not know"
  | "the canvas goes back when nobody waits for it"
  | "the operator hears that the canvas went back, and it did not"
  | "the operator hears that nothing changed, and the canvas went back"
  | "an edit that was saved during the restore goes away"
  | "the canvas goes further than the operator asked"
  | "an edit from before the restore is stored after it";

export interface State {
  readonly storage: Storage;
  readonly kept: Storage | null;
  /** The object goes back to this point when it starts. */
  readonly recovery: Storage | null;
  readonly phase: Phase;
  readonly old: Old | null;
  readonly notes: Notes;
  /** The canvas took the newest note, and has not gone back since. */
  readonly isTaken: boolean;
  /** Notes that nobody waits for any more, and that can still arrive. */
  readonly late: ReadonlyArray<Note>;
  readonly operator: Operator;
  readonly reader: Reader;
  /** The history ids and the entries that were made. */
  readonly made: { readonly histories: number; readonly entries: number };
  readonly broken: RecoveryPromise | null;
}

export const first: Storage = { history: 1, earlier: [], log: [1], taken: 0, mark: 0 };

export const startOf: State = {
  storage: first,
  kept: null,
  recovery: null,
  phase: { tag: "open" },
  old: null,
  notes: { count: 0, ids: [], attempts: [] },
  isTaken: false,
  late: [],
  operator: { attempt: 0, isWaiting: false, point: null, wentBackTo: null, hasNewEdit: false },
  reader: { history: 1, seen: [] },
  made: { histories: 1, entries: 1 },
  broken: null,
};

export const union = (...lists: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<number> =>
  [...new Set(lists.flat())].toSorted((one, other) => one - other);
