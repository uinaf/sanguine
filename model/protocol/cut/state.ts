export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a start takes only a checked snapshot",
  "a start passes over a damaged snapshot",
  "a start reads the history too",
  "a canvas that lacks its first entries does not open",
  "a check starts from a checked snapshot",
  "two wrong snapshots in a row are enough",
  "the log is cut below the older snapshot",
  "both snapshots are looked at before the cut",
  "a snapshot goes only when two newer ones are checked",
  "the copy is published before the cut",
  "a copy is read back before it is published",
  "each copy has a new name",
  "every step checks the fence",
  "a read sees the ranges and the hot log at one moment",
  "a copy that is gone is read again",
  "a reader hears where the log starts",
] as const;

export type Guard = (typeof guards)[number];

export interface Budget {
  /** A server or the checker is gone. */
  readonly crash: number;
  /** A claim while another server still thinks that it owns the canvas. */
  readonly takeover: number;
  readonly lostAnswer: number;
  /** A part of a stored snapshot is lost on the disk. */
  readonly damage: number;
  /** Only the first half of a copy arrives, and the server does not notice. */
  readonly halfCopy: number;
  /** The program that writes a snapshot makes a mistake, always the same one. */
  readonly wrong: number;
}

export type Fault = keyof Budget;

export interface Config {
  readonly edits: number;
  readonly hasReader: boolean;
  readonly budget: Budget;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

export interface Snapshot {
  readonly name: number;
  /** It holds every entry up to here. */
  readonly position: number;
  /** `wrong` is the verdict of the checker. */
  readonly tag: "being written" | "stored" | "checked" | "wrong";
  readonly parts: number;
  readonly isWrong: boolean;
  readonly isDamaged: boolean;
}

/** Entries that are copied to the history. */
export interface Range {
  readonly name: number;
  readonly from: number;
  readonly to: number;
  readonly isPublished: boolean;
  readonly copy: "none" | "half" | "whole";
}

export interface Journal {
  readonly fence: number;
  readonly head: number;
  /** The first position of the hot log. */
  readonly hotFrom: number;
  /** In the order in which they were taken. */
  readonly snapshots: ReadonlyArray<Snapshot>;
  readonly ranges: ReadonlyArray<Range>;
}

export type Job =
  | { readonly tag: "snapshot"; readonly name: number }
  | {
      readonly tag: "cut";
      readonly name: number;
      readonly to: number;
      readonly next: "copy" | "publish" | "cut";
    };

export type Server =
  | { readonly phase: "down" }
  | { readonly phase: "picks a snapshot"; readonly fence: number }
  | { readonly phase: "reads the log"; readonly fence: number; readonly position: number }
  | {
      readonly phase: "serving";
      readonly fence: number;
      readonly position: number;
      readonly job: Job | null;
    };

export type Serving = Extract<Server, { phase: "serving" }>;

export interface Verdict {
  readonly name: number;
  readonly isGood: boolean;
}

/** Another process, without a claim. It looks at one snapshot at a time. */
export type Checker =
  | { readonly tag: "idle" }
  | { readonly tag: "compares"; readonly name: number; readonly isBaseWrong: boolean }
  | ({ readonly tag: "answers" } & Verdict);

/** Something that reads the log from its first entry, without a claim. */
export interface Reader {
  readonly position: number;
  /** What the list of ranges has for the next entry. */
  readonly found:
    | { readonly tag: "nothing yet" }
    | { readonly tag: "no copy" }
    | { readonly tag: "copy"; readonly name: number };
}

/** What happened and leaves no other trace. */
export type Slip =
  | "a canvas opens with something else than its entries"
  | "a canvas does not open, although it can"
  | "a reader finds a hole"
  | "a reader misses entries and does not hear of it";

export interface State {
  readonly journal: Journal;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly checker: Checker;
  readonly reader: Reader;
  readonly story: {
    readonly left: Budget;
    /** History up to here was old enough and is deleted. */
    readonly deletedTo: number;
    /** Checked snapshots that were damaged since the owner last looked at both. */
    readonly damagedSinceLook: number;
    readonly isRefused: boolean;
    readonly slips: ReadonlyArray<Slip>;
  };
}

/** Server A owns an empty canvas. */
export const startOf = ({ budget }: Config): State => ({
  journal: { fence: 1, head: 0, hotFrom: 1, snapshots: [], ranges: [] },
  servers: {
    A: { phase: "serving", fence: 1, position: 0, job: null },
    B: { phase: "down" },
  },
  checker: { tag: "idle" },
  reader: { position: 0, found: { tag: "nothing yet" } },
  story: { left: budget, deletedTo: 0, damagedSinceLook: 0, isRefused: false, slips: [] },
});

export const isWhole = ({ parts, isDamaged }: Snapshot): boolean => parts === 2 && !isDamaged;

/** The newest one is the last. */
export const checkedOf = ({ snapshots }: Journal): ReadonlyArray<Snapshot> =>
  snapshots.filter(({ tag }) => tag === "checked");
