export const instanceNames = ["the object", "the old instance"] as const;

export type InstanceName = (typeof instanceNames)[number];

/** Each guard is a sentence of the rules, or something that Cloudflare does. A case takes some of them out. */
export const guards = [
  "agents wait after a start without sockets",
  "agents wait after a wake with open sockets",
  "a wait begins again at each start",
  "work that waits keeps the object awake",
  "nothing else keeps the object awake",
  "a hold ends before the check runs out",
  "a check counts from its question",
  "a check is more than a plain read",
  "an instance without a check is quiet",
  "a removal waits after a start",
  "a removal that is asked again waits too",
  "a start asks the log who was removed",
  "each message looks at the end of the pass",
  "the storage refuses an old instance",
  "a check compares the history",
  "a commit compares the history",
  "a start compares the history of each socket",
  "a hold stays within its stored end",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  /** How many ticks a check of O6 counts. */
  readonly check: number;
  /** How many ticks a hold lasts. */
  readonly hold: number;
  /** The clock margin of H6. */
  readonly margin: number;
  /** How many ticks each clock can miss while it counts. */
  readonly missedTicks: number;
  /** How long agents wait after a start. */
  readonly wait: number;
  readonly has: {
    /** Ann holds a card, and an agent wants to edit it. */
    readonly ann: boolean;
    /** Vic watches, and is removed. */
    readonly removal: boolean;
    /** Vic watches, and the pass ends. */
    readonly pass: boolean;
    /** A new instance can start while the earlier one still runs. */
    readonly old: boolean;
    /** An operator restores the canvas. */
    readonly restore: boolean;
    /** The other design: the object stores until when a hold can exist, and agents wait for that. */
    readonly storedEnd: boolean;
  };
  readonly without: ReadonlySet<Guard>;
}

/** Every number is the time that is left, in ticks. A slow clock has missed some of them. */
export interface Timer {
  readonly left: number;
  readonly missed: number;
}

export interface Instance {
  /** How long the last check still counts. */
  readonly check: Timer;
  /** The storage has answered a check, and the instance has not heard it yet. */
  readonly answer: (Timer & { readonly isCurrent: boolean }) | null;
  readonly hold: number;
  /** An edit of the agent. It waits in memory, or it is on its way to the storage. */
  readonly edit: "none" | "waits" | "sent";
  readonly removal: "unknown" | "stored here" | "read in the log";
  readonly history: 1 | 2;
  /** Until when a hold can exist, as this instance counts it. */
  readonly end: Timer;
}

export interface Ann {
  readonly at: InstanceName | "nowhere";
  /** How long her client still counts on the hold. */
  readonly belief: Timer;
  readonly question: { readonly to: InstanceName; readonly age: number } | null;
  readonly grant: Timer | null;
}

export interface Vic {
  readonly at: InstanceName | "nowhere";
  readonly removal: "none" | "stored" | "returned";
  readonly pass: number;
  readonly history: 1 | 2;
}

/** What outlives every instance, and the time since the last start. */
export interface Storage {
  readonly history: 1 | 2;
  /** How long an earlier instance can still count its last check. It begins at each start, and is 0 when none is left. */
  readonly sinceStart: number;
  /** How long agents still wait. */
  readonly wait: number;
  /** How long the old history may still go out after a restore. */
  readonly sinceRestore: number;
  /** Until when a hold can exist, as it is stored. */
  readonly end: number;
}

export type SleepPromise =
  | "an agent overwrites a held card"
  | "an old instance stores an edit"
  | "an edit from before a restore is stored after it"
  | "an edit is forgotten in a sleep, and nobody sends it again"
  | "a quiet canvas can not sleep"
  | "an old instance still sends when its time is over"
  | "a removed person gets something after the removal returned"
  | "a removed person gets something from an instance that started after the removal"
  | "a person gets something after the end of the pass"
  | "the old history still goes out when its time is over"
  | "a pass from before a restore still counts";

export interface State {
  /** The newest instance. It is null while the object sleeps. */
  readonly now: Instance | null;
  /** An earlier instance that still runs. */
  readonly old: Instance | null;
  readonly ann: Ann;
  readonly vic: Vic;
  readonly storage: Storage;
  readonly broken: SleepPromise | null;
}

export const nothing: Timer = { left: 0, missed: 0 };

export const timerOf = (left: number): Timer => (left > 0 ? { left, missed: 0 } : nothing);

/** The object is awake for a long time already, and everybody is connected. */
export const startOf = ({ check, has }: Config): State => ({
  now: {
    check: timerOf(check),
    answer: null,
    hold: 0,
    edit: "none",
    removal: "unknown",
    history: 1,
    end: nothing,
  },
  old: null,
  ann: {
    at: has.ann ? "the object" : "nowhere",
    belief: nothing,
    question: null,
    grant: null,
  },
  vic: {
    at: has.removal || has.pass || has.restore ? "the object" : "nowhere",
    removal: "none",
    pass: has.pass ? check + 1 : 0,
    history: 1,
  },
  storage: { history: 1, sinceStart: 0, wait: 0, sinceRestore: 0, end: 0 },
  broken: null,
});

export const instanceOf = (state: State, name: InstanceName): Instance | null =>
  name === "the object" ? state.now : state.old;

export const less = (left: number): number => Math.max(0, left - 1);
