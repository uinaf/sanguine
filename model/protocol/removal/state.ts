export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a removed person hears the truth before the connection ends",
  "a question under an old pass is answered",
  "no edit is refused because of a removal",
  "a removal waits until an older server is quiet",
  "an agent is checked together with its person",
  "the core stores nothing under a pass that is over",
  "a removal ends the runs in the same entry",
  "fewer permissions end no run",
  "fewer permissions leave a read-only connection alone",
  "the room reads on after an entry that traps",
  "the entry that traps counts too",
  "an entry that nobody can read lets nobody in",
  "a new pass takes the head of the journal",
  "a removal that nobody can store shuts the person out at once",
  "a removal that nobody can store is not a success",
  "a room that opens again does not forget who is out",
  "a new pass does not let in somebody who is out",
  "a stored removal ends the time outside",
  "the time outside ends with the old passes",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  readonly servers: 1 | 2;
  /** True for a removal, false for fewer permissions. */
  readonly endsRuns: boolean;
  readonly has: {
    /** Ben has one edit. */
    readonly edit: boolean;
    /** An agent has an open run for Ben, and can save once in it. */
    readonly agent: boolean;
  };
  /** The entry that stops every core that is built again. */
  readonly trap: "none" | "a change of Ann" | "the removal";
  /** Nobody can read the entry that traps. */
  readonly isUnreadable: boolean;
  readonly without: ReadonlySet<Guard>;
}

export type Entry =
  | "the edit of Ben"
  | "the edit of the agent"
  | "a change of Ann"
  | "the removal"
  | "the end of the run";

/** One canvas on one server. */
export interface Room {
  readonly isOwner: boolean;
  /** The core ends before the entry that traps. */
  readonly isReadOnly: boolean;
  /** It lets nobody in. */
  readonly isClosed: boolean;
  /** Passes with a lower position are over. */
  readonly endsAt: number;
  readonly removal: "none" | "door closed" | "run is open" | "told";
  readonly batch: {
    readonly entry: Entry;
    readonly pass: PassName | null;
    readonly isStored: boolean;
  } | null;
}

/** A process. Its memory goes away when it stops, and not when a room opens again. */
export interface Server {
  readonly room: Room | null;
  /** Ben is shut out in memory. */
  readonly out: {
    /** The head of the journal at that moment. */
    readonly head: number;
    /** Every pass from before the last call here has ended. */
    readonly isOver: boolean;
  } | null;
  /** It has answered that Ben is not removed yet, but out here. */
  readonly saidNotYet: boolean;
}

export type PassName = "old" | "new";

export interface Connection {
  readonly at: ServerName;
  readonly pass: PassName;
}

/** Ben, or the agent that works for him. */
export type Who = "Ben" | "the agent";

export interface Passes {
  /** The position of the pass from before the first call, or null when every such pass has ended. */
  readonly old: number | null;
  /** The app has let Ben in again. */
  readonly new: { readonly position: number; readonly isAfterRemoval: boolean } | null;
}

export interface App {
  readonly call: "not made" | "made" | "returned";
  /** Ben was let in again before the call returned, so the app does not repeat it. */
  readonly isGivenUp: boolean;
}

export type RemovalPromise =
  | "somebody hears something with an older pass after the removal returned"
  | "a removal has returned, and it is not stored"
  | "somebody who is out here hears something with an older pass"
  | "a person is sent away, and does not hear that the edit was saved"
  | "an edit of a removed person is refused"
  | "an edit is stored under a pass that is over"
  | "a removal has returned, and a run of the person is still open"
  | "a run ends although the person only got other permissions"
  | "a reduction that cannot be stored shuts somebody out"
  | "somebody who was let in again stays out";

export interface State {
  readonly log: ReadonlyArray<Entry>;
  readonly isRepaired: boolean;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly connections: Readonly<Record<Who, Connection | null>>;
  readonly edit: "none" | "open" | "saved" | "refused";
  readonly passes: Passes;
  readonly app: App;
  readonly broken: RemovalPromise | null;
}

export const emptyRoom: Room = {
  isOwner: true,
  isReadOnly: false,
  isClosed: false,
  endsAt: 0,
  removal: "none",
  batch: null,
};

export const started: Server = { room: null, out: null, saidNotYet: false };

/** Server A has the canvas, and Ben and the agent are connected to it. */
export const startOf = ({ has }: Config): State => ({
  log: [],
  isRepaired: false,
  servers: { A: { ...started, room: emptyRoom }, B: started },
  connections: {
    Ben: { at: "A", pass: "old" },
    "the agent": has.agent ? { at: "A", pass: "old" } : null,
  },
  edit: "none",
  passes: { old: 0, new: null },
  app: { call: "not made", isGivenUp: false },
  broken: null,
});
