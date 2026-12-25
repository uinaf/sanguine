export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a start takes only a checked snapshot",
  "a start passes over a damaged snapshot",
  "a start without a snapshot begins with entry 1",
  "a canvas that lacks its first entries does not open",
  "a check starts from a checked snapshot",
  "two wrong snapshots in a row are enough",
  "a damaged snapshot does not count as wrong",
  "only entries below the older snapshot are deleted",
  "both snapshots are looked at before anything is deleted",
  "a snapshot goes only when two newer ones are checked",
  "the start of the log moves before an entry is deleted",
  "a read obeys the start of the log",
  "a read sees the start of the log and the entries at one moment",
  "a reader hears where the log starts",
  "a snapshot that goes while it is read is no damage",
  "a reader passes over a damaged snapshot",
  "every step checks the fence",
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

export interface Journal {
  readonly fence: number;
  readonly head: number;
  /** The mark: the position where the log starts. */
  readonly start: number;
  /** The first entry that is really there. Entries before the mark are deleted one after the other. */
  readonly firstEntry: number;
  /** In the order in which they were taken. */
  readonly snapshots: ReadonlyArray<Snapshot>;
}

/** The owner has looked at both snapshots before `drop` and `delete`. */
export type Job =
  | { readonly tag: "write"; readonly name: number }
  | { readonly tag: "drop"; readonly name: number }
  | { readonly tag: "delete"; readonly start: number };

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
  readonly found: "good" | "wrong" | "damaged";
}

/** Another process, without a claim. It looks at one snapshot at a time. */
export type Checker =
  | { readonly tag: "idle" }
  | { readonly tag: "compares"; readonly name: number; readonly isBaseWrong: boolean }
  | ({ readonly tag: "answers" } & Verdict);

/** Something that reads the log from its first entry, without a claim. */
export interface Reader {
  readonly position: number;
  readonly next:
    | { readonly tag: "asks" }
    | { readonly tag: "reads entries" }
    | { readonly tag: "reads a snapshot"; readonly name: number };
}

/** What happened and leaves no other trace. */
export type Slip =
  | "a canvas opens with something else than its entries"
  | "a canvas does not open, although it can"
  | "snapshots stop, because a part was damaged"
  | "a reader finds a hole"
  | "a reader misses entries and does not hear of it"
  | "a reader goes on from a damaged snapshot"
  | "a reader calls a snapshot damaged that is not";

export interface State {
  readonly journal: Journal;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly checker: Checker;
  readonly reader: Reader;
  readonly story: {
    readonly left: Budget;
    /** Checked snapshots that were damaged since the owner last looked at both. */
    readonly damagedSinceLook: number;
    readonly isRefused: boolean;
    readonly slips: ReadonlyArray<Slip>;
  };
}

/** Server A owns an empty canvas. */
export const startOf = ({ budget }: Config): State => ({
  journal: { fence: 1, head: 0, start: 1, firstEntry: 1, snapshots: [] },
  servers: {
    A: { phase: "serving", fence: 1, position: 0, job: null },
    B: { phase: "down" },
  },
  checker: { tag: "idle" },
  reader: { position: 0, next: { tag: "asks" } },
  story: { left: budget, damagedSinceLook: 0, isRefused: false, slips: [] },
});

export const isWhole = ({ parts, isDamaged }: Snapshot): boolean => parts === 2 && !isDamaged;

/** The newest one is the last, and it has the highest position. */
export const checkedOf = ({ snapshots }: Journal): ReadonlyArray<Snapshot> =>
  snapshots
    .filter(({ tag }) => tag === "checked")
    .toSorted((one, other) => one.position - other.position);

/** What `read` can give after this position: every entry up to the head, or `starts_at`. */
export const isAfterStart = ({ start }: Journal, position: number): boolean =>
  position + 1 >= start;

/** It can open a canvas, start a check and serve a reader. */
export const isUsable = (journal: Journal, snapshot: Snapshot): boolean =>
  snapshot.tag === "checked" && isWhole(snapshot) && isAfterStart(journal, snapshot.position);
