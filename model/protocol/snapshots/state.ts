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
  "every step checks the history id",
  "a name is never used twice",
  "a piece is deleted only before the start in the database",
  "going back takes away every later snapshot",
  "nobody goes back to where the canvas cannot open",
  "a start takes the newest usable snapshot",
  "a start takes no snapshot from before the start of the log",
  "a snapshot waits for no other one",
  "a snapshot is newer than the last checked one",
  "a snapshot is published only when all its parts are there",
  "a part is written only before the snapshot is stored",
  "a check starts from a whole snapshot",
  "a check starts from a snapshot that the log still follows",
  "a check starts from a snapshot that is not newer",
  "the verdict counts only for the snapshot with this name",
  "the entry at the older snapshot stays",
  "both snapshots are usable, and not only whole",
  "a reader takes no snapshot from before the start of the log",
  "a damaged snapshot stays when the next one cannot be checked",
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
  /** A backup of the whole database comes back. */
  readonly restore: number;
  /** The operator takes the canvas back to an earlier position, in the same database. */
  readonly goBack: number;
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

/** One digit for each entry: the history in which it was saved. */
export type Log = string;

export interface Snapshot {
  readonly name: number;
  /** It holds every entry up to here. */
  readonly position: number;
  readonly log: Log;
  /** `wrong` is the verdict of the checker. */
  readonly tag: "being written" | "stored" | "checked" | "wrong";
  readonly parts: number;
  readonly isWrong: boolean;
  readonly isDamaged: boolean;
}

export interface Journal {
  /** A restore creates a new one, and can bring back an older fence. */
  readonly history: number;
  readonly fence: number;
  readonly log: Log;
  /** The mark: the position where the log starts. */
  readonly start: number;
  /** The first entry that is really there. Entries before the mark are deleted one after the other. */
  readonly firstEntry: number;
  /** In the order in which they were taken. */
  readonly snapshots: ReadonlyArray<Snapshot>;
}

/** The owner has looked at both snapshots before `drop` and `delete`. */
export type Job =
  | { readonly tag: "write"; readonly name: number; readonly log: Log }
  | { readonly tag: "drop"; readonly name: number }
  | { readonly tag: "delete"; readonly start: number }
  | { readonly tag: "clear"; readonly start: number };

export interface Claim {
  readonly history: number;
  readonly fence: number;
}

export type Server =
  | { readonly phase: "down" }
  | ({ readonly phase: "picks a snapshot" } & Claim)
  | ({ readonly phase: "reads the log"; readonly log: Log } & Claim)
  | {
      readonly phase: "serving";
      readonly history: number;
      readonly fence: number;
      /** Its confirmed copy. */
      readonly log: Log;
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
  | {
      readonly tag: "compares";
      readonly name: number;
      readonly isBaseWrong: boolean;
      /** What it has read up to the position of the snapshot. */
      readonly log: Log;
    }
  | ({ readonly tag: "answers" } & Verdict);

/** Something that reads the log from its first entry, without a claim. */
export interface Reader {
  readonly history: number;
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
  | "a reader calls a snapshot damaged that is not"
  | "a right snapshot counts as wrong"
  | "a check has nothing right to start from";

/** What happened to the checked snapshots since the owner last looked at both. */
export interface Damage {
  readonly count: number;
  /** So many must be damaged before a canvas may refuse to open. */
  readonly needed: number;
}

export interface Backup {
  readonly journal: Journal;
  readonly damage: Damage;
}

export interface State {
  readonly journal: Journal;
  readonly backup: Backup | null;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly checker: Checker;
  readonly reader: Reader;
  readonly story: {
    readonly left: Budget;
    readonly damage: Damage;
    readonly isRefused: boolean;
    readonly slips: ReadonlyArray<Slip>;
  };
}

export const noDamage: Damage = { count: 0, needed: 2 };

/** Server A owns an empty canvas. */
export const startOf = ({ budget }: Config): State => ({
  journal: { history: 1, fence: 1, log: "", start: 1, firstEntry: 1, snapshots: [] },
  backup: null,
  servers: {
    A: { phase: "serving", history: 1, fence: 1, log: "", job: null },
    B: { phase: "down" },
  },
  checker: { tag: "idle" },
  reader: { history: 1, position: 0, next: { tag: "asks" } },
  story: { left: budget, damage: noDamage, isRefused: false, slips: [] },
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

/** Not a step of the model: the truth about a snapshot. */
export const isRight = ({ log }: Journal, snapshot: Snapshot): boolean =>
  isWhole(snapshot) && !snapshot.isWrong && log.startsWith(snapshot.log);

/** It can open a canvas, start a check and serve a reader. */
export const isUsable = (journal: Journal, snapshot: Snapshot): boolean =>
  snapshot.tag === "checked" && isWhole(snapshot) && isAfterStart(journal, snapshot.position);
