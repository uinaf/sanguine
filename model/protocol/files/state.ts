export const instanceNames = ["the object", "the old instance"] as const;

export type InstanceName = (typeof instanceNames)[number];

/** Each guard is a proposed sentence for the rules. A case takes some of them out. */
export const guards = [
  "the list names a file only when the store has it",
  "the list names a file before its entries go",
  "an entry goes only when the list in the storage has it",
  "the step that names a file compares the history",
  "a file name is never used twice",
  "a file stays while its move is open",
  "a file stays while a backup can name it",
  "who deletes a file checks after the look",
  "going back shortens the list",
  "a restore and its new history are one step",
  "a missing file is asked for again",
  "a read takes the list and the entries from one moment",
  "who reads for others is current",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  /** The canvas gets no more entries than this. */
  readonly entries: number;
  /** No more files than this are written. */
  readonly files: number;
  readonly has: {
    /** The start of the log can move past a file. */
    readonly start: boolean;
    /** The operator takes the canvas back to an earlier position. */
    readonly back: boolean;
    /** A backup of the whole storage is taken, and can come back. */
    readonly backup: boolean;
    /** Somebody reads the log from its first entry. */
    readonly reader: boolean;
  };
  readonly without: ReadonlySet<Guard>;
}

/** An entry is the number of restores before it, and one. So two entries with one position differ. */
export type Entry = 1 | 2;

export interface Range {
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

export interface File {
  readonly name: string;
  readonly from: number;
  readonly entries: ReadonlyArray<Entry>;
}

/** What the object keeps on its disk. */
export interface Storage {
  readonly history: 1 | 2;
  /** The first entry that counts. */
  readonly start: number;
  /** One place for each position. It is null when the entry was deleted here. */
  readonly entries: ReadonlyArray<Entry | null>;
  /** Which entries are in which file. */
  readonly list: ReadonlyArray<Range>;
}

/** What one instance has in its memory. */
export interface Instance {
  readonly move: {
    readonly file: File;
    readonly history: 1 | 2;
    readonly state: "on its way" | "stored" | "confirmed";
  } | null;
  /** Nobody named this file when the instance looked, and it goes next. */
  readonly leftover: string | null;
  /** Only a case without a guard uses it: what this instance has put on the list. */
  readonly remembered: Range | null;
  /** The disk as an old instance still reads it. It is null for the object, which reads the real one. */
  readonly oldDisk: Pick<Storage, "history" | "list"> | null;
}

export interface Reader {
  readonly history: 1 | 2;
  readonly next: number;
  /** The file that the reader was sent to. */
  readonly file: string | null;
  /** Only a case without a guard uses it: the list did not have the entry a moment ago. */
  readonly hasSeenList: boolean;
}

export type FilesPromise =
  | "an entry is nowhere"
  | "an entry is not the one that was stored"
  | "a reader finds a hole"
  | "a reader gets an entry of another history";

export interface State {
  readonly storage: Storage;
  /** How many entries are from before the restore. It is null before a restore. */
  readonly backTo: number | null;
  readonly backup: Storage | null;
  readonly hadBackup: boolean;
  readonly now: Instance;
  /** An earlier instance that still runs. */
  readonly old: Instance | null;
  readonly store: ReadonlyArray<File>;
  /** Files on their way to the store that nobody waits for any more. */
  readonly late: ReadonlyArray<File>;
  readonly written: number;
  readonly reader: Reader;
  readonly broken: FilesPromise | null;
}

export const fresh: Instance = { move: null, leftover: null, remembered: null, oldDisk: null };

export const startOf: State = {
  storage: { history: 1, start: 1, entries: [1, 1], list: [] },
  backTo: null,
  backup: null,
  hadBackup: false,
  now: fresh,
  old: null,
  store: [],
  late: [],
  written: 0,
  reader: { history: 1, next: 1, file: null, hasSeenList: false },
  broken: null,
};

export const has = ({ from, to }: Range, position: number): boolean =>
  from <= position && position <= to;

export const entryIn = ({ from, entries }: File, position: number): Entry | undefined =>
  entries[position - from];

/** The entry that stands at this position in the history of a reader. */
export const entryOf = (history: 1 | 2, backTo: number | null, position: number): Entry =>
  history === 2 && backTo !== null && position > backTo ? 2 : 1;
