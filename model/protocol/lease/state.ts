export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "the journal checks the fence",
  "agents wait after a takeover",
  "a hold ends before the claim",
  "no new hold while an agent's edit is open",
  "an agent's edit looks for holds",
  "an undo looks for holds",
  "a hold ends by itself",
  "releases are numbered",
  "a server without a claim is quiet",
  "a removal waits after a takeover",
  "a client counts a hold from its question",
  "a relay obeys a removal",
  "a removal waits for relays",
  "the journal looks for stored holds",
  "a stored hold belongs to one grab",
  "a release waits for the edits before it",
  "a hold that waits goes before the next group",
  "a canvas with a hold is not given back as free",
  "a server that still waits gives nothing back as free",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  /** How many ticks a claim lasts. */
  readonly claim: number;
  /** How many ticks a hold lasts. */
  readonly hold: number;
  /** The clock margin of H6. */
  readonly margin: number;
  /** How many ticks each clock can miss during one claim or hold. */
  readonly missedTicks: number;
  /** How long agents, undo and removals wait after a takeover. */
  readonly wait: number;
  readonly has: {
    /** Ann drags a card, and an agent wants to edit it. */
    readonly ann: boolean;
    /** Vic watches, and is removed. */
    readonly vic: boolean;
    /** Vic gets each edit of the agent. */
    readonly news: boolean;
    /** A server that only reads the log also sends to Vic. */
    readonly relay: boolean;
    /** An undo in place of the agent's edits. */
    readonly undo: boolean;
    /** The design that was not chosen: the journal stores each hold. */
    readonly storedHolds: boolean;
    /** Ann sends an edit of the card just before she lets it go. */
    readonly drop: boolean;
    /** A server remembers a question for a hold that came while an agent's edit was open. */
    readonly queue: boolean;
    /** A server can stop as planned and give the canvas back. Ann may not hear of it. */
    readonly stops: boolean;
  };
  readonly without: ReadonlySet<Guard>;
}

/** Every number is the time that is left, in ticks. */
export interface Server {
  readonly isOwner: boolean;
  readonly claim: number;
  readonly missed: number;
  readonly wait: number;
  readonly hold: number;
  /** The hold belongs to what Ann drags now, and not to an earlier grab. */
  readonly isCurrentGrab: boolean;
  readonly hasOpenEdit: boolean;
  /** An edit of the agent is stored, and Vic has not got it from this server. */
  readonly hasNews: boolean;
  readonly knowsRemoval: boolean;
}

export interface Ann {
  readonly at: ServerName | "offline" | "gone";
  readonly isDragging: boolean;
  /** How long Ann's client still counts on the hold. */
  readonly belief: { readonly left: number; readonly missed: number };
  readonly question: {
    readonly to: ServerName;
    readonly age: number;
    readonly isOld: boolean;
    /** The server has it, and an agent's edit was open when it came. */
    readonly isWaiting: boolean;
  } | null;
  readonly grant: { readonly left: number; readonly missed: number } | null;
  readonly releaseTo: ServerName | null;
  /** Ann's edit that no server has decided yet. Her release is behind it. */
  readonly edit: { readonly to: ServerName; readonly isOvertaken: boolean } | null;
  readonly goneFor: number;
}

export interface Vic {
  readonly at: ServerName | "relay" | "offline";
  readonly removal: "none" | "stored" | "returned";
  /** How long the removal still waits for relays. */
  readonly wait: number;
  readonly relay: { readonly left: number; readonly knowsRemoval: boolean };
}

export interface Card {
  /** An agent's edit is on its way from the owner to the journal. */
  readonly isSent: boolean;
  /** The same from a server that lost its claim. */
  readonly isSentLate: boolean;
  readonly isUndo: boolean;
  readonly isUndone: boolean;
  /** The undo took the card away. */
  readonly isDeleted: boolean;
  readonly isHoldStored: boolean;
  /** The last owner gave the canvas back, and said that nobody has to wait. */
  readonly isFree: boolean;
  readonly broken: LeasePromise | null;
}

export type LeasePromise =
  | "an agent overwrites a held card"
  | "an undo overwrites a held card"
  | "a card changes after a hold on it was granted"
  | "a removed person gets something after the removal returned"
  | "a server without a claim sends an agent's edit to a person"
  | "a hold outlives its holder"
  | "an agent gets in between Ann's edit and her release"
  | "an agent goes before a hold that waits";

export interface State {
  readonly servers: Readonly<Record<ServerName, Server | null>>;
  readonly ann: Ann;
  readonly vic: Vic;
  readonly card: Card;
}

export const nothing = { left: 0, missed: 0 };

/** Server A owns the canvas. Ann and Vic are connected to it, when the case has them. */
export const startOf = ({ claim, has }: Config): State => ({
  servers: {
    A: {
      isOwner: true,
      claim,
      missed: 0,
      wait: 0,
      hold: 0,
      isCurrentGrab: false,
      hasOpenEdit: false,
      hasNews: false,
      knowsRemoval: false,
    },
    B: null,
  },
  ann: {
    at: has.ann ? "A" : "offline",
    isDragging: false,
    belief: nothing,
    question: null,
    grant: null,
    releaseTo: null,
    edit: null,
    goneFor: 0,
  },
  vic: {
    at: has.vic ? "A" : "offline",
    removal: "none",
    wait: 0,
    relay: { left: 0, knowsRemoval: false },
  },
  card: {
    isSent: false,
    isSentLate: false,
    isUndo: false,
    isUndone: false,
    isDeleted: false,
    isHoldStored: false,
    isFree: false,
    broken: null,
  },
});

/** Two holds one after the other, and the clock margin. */
export const longestHold = ({ hold, margin }: Config): number => 2 * hold + margin;

export const less = (left: number): number => Math.max(0, left - 1);
