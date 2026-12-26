export const instanceNames = ["the object", "the old instance"] as const;

export type InstanceName = (typeof instanceNames)[number];

/** Each guard is a sentence of the rules, or something that Cloudflare does. A case takes some of them out. */
export const guards = [
  "a moment is stored before a hold is granted",
  "a grant waits until the moment is stored",
  "a renewal looks at the moment too",
  "the object counts a hold with the margin",
  "agents wait after a start until the stored moment",
  "a later moment does not make a wait longer",
  "a restore stores the latest moment",
  "work that waits keeps the object awake",
  "nothing else keeps the object awake",
  "a hold ends before the check runs out",
  "a check counts from its question",
  "a check is a write",
  "an instance without a check is quiet",
  "a removal waits after a start",
  "a removal that is asked again waits too",
  "a start asks the log who was removed",
  "each message looks at the end of the pass",
  "the storage refuses an old instance",
  "a check compares the history",
  "a commit compares the history",
  "a start compares the history of each socket",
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
  /** How many ticks the clocks of two instances can differ. */
  readonly apart: number;
  /** How many ticks ahead the stored moment is. */
  readonly ahead: number;
  /** The design that was not chosen: nothing is stored, and agents wait so long after each start. */
  readonly wait: number | null;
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
  /** How many later moments were stored while this edit waited. */
  readonly later: number;
  readonly removal: "unknown" | "stored here" | "read in the log";
  readonly history: 1 | 2;
  /** How many ticks its clock is behind the fastest one. */
  readonly behind: number;
  /** The newest moment that it knows as stored. No hold ends later. */
  readonly moment: number;
  /** A later moment that is on its way to the storage, or stored without an answer yet. */
  readonly write: { readonly moment: number; readonly isStored: boolean } | null;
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
  /**
   * The stored moment, as the time that is left on the fastest clock. It can be below 0,
   * because a slower clock reaches the moment later.
   */
  readonly moment: number;
}

export type SleepPromise =
  | "an agent overwrites a held card"
  | "an old instance stores an edit"
  | "an edit from before a restore is stored after it"
  | "an edit is forgotten in a sleep, and nobody sends it again"
  | "an agent waits as long as Ann drags"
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

/** No clock and no margin makes a difference for a moment that is so long ago. */
export const longAgo = ({ apart, margin }: Config): number => -(apart + margin);

export const nothing: Timer = { left: 0, missed: 0 };

export const timerOf = (left: number): Timer => (left > 0 ? { left, missed: 0 } : nothing);

/** The object is awake for a long time already, and everybody is connected. */
export const startOf = (config: Config): State => {
  const { check, has } = config;
  const moment = longAgo(config);

  return {
    now: {
      check: timerOf(check),
      answer: null,
      hold: 0,
      edit: "none",
      later: 0,
      removal: "unknown",
      history: 1,
      behind: 0,
      moment,
      write: null,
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
    storage: { history: 1, sinceStart: 0, wait: 0, sinceRestore: 0, moment },
    broken: null,
  };
};

export const instanceOf = (state: State, name: InstanceName): Instance | null =>
  name === "the object" ? state.now : state.old;

export const less = (left: number): number => Math.max(0, left - 1);
