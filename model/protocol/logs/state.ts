export const people = ["Ann", "Bo"] as const;

export type Person = (typeof people)[number];

export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

export const logNames = ["canvas", "page"] as const;

/** The log of the canvas, and the log of one artifact in it. */
export type LogName = (typeof logNames)[number];

/** The canvas gets only the removal of Ann, and the page only saves. */
export type Entry = "removal" | Person;

export type Logs = Readonly<Record<LogName, ReadonlyArray<Entry>>>;

/** Each guard is a sentence of the rules, but not the one about a lower head: it is not needed. */
export const guards = [
  "every log checks the fence of the canvas",
  "every log checks the history of the canvas",
  "the fence is checked under the lock",
  "a new fence never goes on an old decision",
  "a new fence never goes on an old removal",
  "a removal closes the door first",
  "a removal waits for the open batch of every log",
  "a removal that the database turns down is sent again",
  "a server looks for a save before it decides",
  "a save from before a restore is not decided again",
  "a pass or a run from before a restore does not count",
  "a read checks the history",
  "a read checks the history before the fence",
  "a read is one snapshot",
  "every part of a read is checked",
  "a server reads on until the head",
  "an owner reads again when a read has a lower head",
  "an owner reads again when a read has a lower fence",
  "an owner steps down when a read has a higher fence",
  "a follower keeps its position when a head is lower",
  "a follower believes in a restore only when it knows its own history",
  "a restore keeps the histories of the database that it replaces",
] as const;

export type Guard = (typeof guards)[number];

export interface Budget {
  readonly crash: number;
  /** A claim while another server still thinks that it owns the canvas. */
  readonly takeover: number;
  readonly lostAnswer: number;
  /** The database turns a removal down, for example because the disk is full. */
  readonly failure: number;
  /** The same batch is sent again while the first one is still on its way. */
  readonly copy: number;
  /** A server steps down when a removal waits too long, or when an older copy tells of a restore. */
  readonly giveUp: number;
  /** A copy of the database stops to follow. It is also the backup. */
  readonly oldCopy: number;
  readonly restore: number;
}

export type Fault = keyof Budget;

export interface Config {
  readonly saves: ReadonlyArray<Person>;
  readonly hasRemoval: boolean;
  readonly hasFollower: boolean;
  /** Whose reads can reach the older copy. */
  readonly oldReads: "nobody" | "owners" | "follower";
  readonly budget: Budget;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

/** What one copy of the database has. A restore goes on with an old fence and a new history. */
export interface Copy {
  readonly history: number;
  /** Every history of the canvas before this one. */
  readonly earlier: ReadonlyArray<number>;
  readonly fence: number;
  readonly logs: Logs;
}

export interface Batch {
  readonly log: LogName;
  readonly history: number;
  readonly fence: number;
  readonly head: number;
  readonly entry: Entry;
}

export interface Request extends Batch {
  /** Its fence was right a moment ago. Only without the check under the lock. */
  readonly isChecked: boolean;
  readonly copies: number;
}

export interface Journal extends Copy {
  readonly last: Readonly<Record<LogName, string | null>>;
  readonly requests: ReadonlyArray<Request>;
  /** What the page had when a restore replaced its history: first history 1, then 2. */
  readonly replaced: ReadonlyArray<ReadonlyArray<Entry>>;
}

export interface UpServer {
  readonly phase: "reads canvas" | "reads page" | "serving";
  readonly history: number;
  readonly fence: number;
  /** The head of the canvas when the server claimed it. */
  readonly head: number;
  readonly known: Logs;
  /** Saves that arrived and are not decided. */
  readonly waiting: ReadonlyArray<Person>;
  readonly isDoorClosed: boolean;
  readonly open: Readonly<Record<LogName, Batch | null>>;
}

/** `kept` is a decision from an old claim. Only without the guard. */
export type Server = { readonly phase: "down"; readonly kept: Batch | null } | UpServer;

export type Result = "none" | "open" | "saved" | "not saved" | "unknown";

export interface Save {
  readonly result: Result;
  /** The history in which it was started. */
  readonly history: number;
  /** It was started after the restore, with the pass or in the run from before it. */
  readonly hasOldPass: boolean;
}

export interface Follower {
  readonly history: number;
  readonly position: number;
  /** Everything that it did something with, in this history. */
  readonly heard: ReadonlyArray<Entry>;
  readonly hasChecked: boolean;
}

/** What happened and leaves no other trace. */
export type Slip =
  | "a save of a removed person is stored"
  | "a save from before a restore is stored"
  | "what was removed or stopped before a restore saves after it"
  | "a follower goes back to an older history";

export interface State {
  readonly journal: Journal;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly saves: Readonly<Record<Person, Save>>;
  readonly follower: Follower;
  readonly story: {
    readonly oldCopy: Copy | null;
    readonly removal: { readonly tag: "none" | "asked" | "returned"; readonly history: number };
    readonly left: Budget;
    readonly slips: ReadonlyArray<Slip>;
  };
}

/** A batch keeps its name when it is sent again, and no other decision has it. */
export const nameOf = ({ log, history, fence, head, entry }: Batch): string =>
  `${log} ${history}.${fence}.${head} (${entry === "removal" ? entry : `save of ${entry}`})`;

export const rivalOf = (name: ServerName): ServerName => (name === "A" ? "B" : "A");

/** The server that waits for the answer to this batch. */
export const waiterOf = ({ servers }: State, batch: Batch): ServerName | null =>
  serverNames.find((name) => {
    const server = servers[name];

    if (server.phase === "down") {
      return false;
    }

    const open = server.open[batch.log];

    return open !== null && nameOf(open) === nameOf(batch);
  }) ?? null;

const empty: Logs = { canvas: [], page: [] };

export const newServer = ({ history, fence, logs }: Copy): UpServer => ({
  phase: "reads canvas",
  history,
  fence,
  head: logs.canvas.length,
  known: empty,
  waiting: [],
  isDoorClosed: false,
  open: { canvas: null, page: null },
});

const untouched: Save = { result: "none", history: 1, hasOldPass: false };

/** Server A owns an empty canvas with an empty artifact. */
export const startOf = ({ budget }: Config): State => {
  const copy: Copy = { history: 1, earlier: [], fence: 1, logs: empty };

  return {
    journal: { ...copy, last: { canvas: null, page: null }, requests: [], replaced: [] },
    servers: { A: { ...newServer(copy), phase: "serving" }, B: { phase: "down", kept: null } },
    saves: { Ann: untouched, Bo: untouched },
    follower: { history: 1, position: 0, heard: [], hasChecked: false },
    story: {
      oldCopy: null,
      removal: { tag: "none", history: 1 },
      left: budget,
      slips: [],
    },
  };
};
