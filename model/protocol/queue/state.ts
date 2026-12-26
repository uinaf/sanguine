/** Each guard is a sentence of the rules (E5, E6, E12, E14), or something that the model assumes. A case takes some of them out. */
export const guards = [
  "the page never sends an older edit",
  "a hold also stops requests earlier in the queue",
  "a request that is in the queue waits behind an older edit",
  "a request that the person makes later waits too",
  "a request that was sent before waits too",
  "'not in the log' settles nothing",
  "`unknown` settles no older edit",
  "`place_above_head` settles nothing",
  "'saved' holds until the entry is there",
  "'saved' ends the wait when the page has reached its position",
  "`unknown` ends every other edit",
  "an entry wins over an earlier answer",
  "the page asks again on each connection",
  "a change does not wait",
  "a Stop does not wait",
  "no request from before a restore goes by itself",
  "the page looks at the closed tabs before its first request",
  "an older undo that was never sent holds too",
  "an older edit that has no room holds too",
  "the page takes only what belongs to its person and its canvas",
  "a cancel ends only the request",
  "a drop lets go what waits behind it",
  "proof counts only for the same history",
  "'not saved' without a mark is asked again",
  "after the update no older page hears `unknown`",
] as const;

export type Guard = (typeof guards)[number];

export type QueuePromise =
  | "a page sends an older edit"
  | "a request goes before an older edit is settled"
  | "an older edit lands behind a request that came after it"
  | "a request goes before its page shows what it works on"
  | "a request from before a restore goes by itself"
  | "an older edit goes away, and nobody proved or dropped it"
  | "an edit goes out for somebody else";

/** A request is a start or an undo of a run. An older one was made by another version of the app. */
export type Kind = "older edit" | "older undo" | "change" | "start" | "undo" | "Stop";

export type ItemState =
  | "open"
  | "sent"
  | "asked"
  | "unknown"
  | "saved, and its entry is not there"
  | "ended"
  | "from before a restore"
  | "gone";

export interface Given {
  readonly name: string;
  readonly kind: Kind;
  readonly state?: ItemState;
  /** The history in which the run of an undo began. 0 is another run, which is always there. */
  readonly run?: number;
}

export interface Item extends Required<Given> {
  /** It is in the hands of this page, or this page at least knows of it. */
  readonly isHere: boolean;
  /** The page sent it, or asked for it, on this connection. */
  readonly isTried: boolean;
  readonly history: number;
  /** It was there before the start of the log could pass anything. */
  readonly isEarly: boolean;
  /** It went out before the page could know of the closed tab. */
  readonly wasFree: boolean;
  /** Its entry, a proof or a drop ended it, or it had its end before the update. Only the model knows this. */
  readonly isSettled: boolean;
  /** The page heard "saved", and does not have the entry. Only the model knows this. */
  readonly isOwed: boolean;
}

export interface Budget {
  /** The connection ends, and comes back. */
  readonly drop: number;
  /** The page was away for so long that it gets the whole canvas and not each entry. */
  readonly jump: number;
  /** Another device with a copy, or an older page, sends the older edit. */
  readonly copy: number;
  /** The start of the log passes the place of every early edit. */
  readonly pass: number;
  /** The server is behind the page. */
  readonly behind: number;
  readonly restore: number;
  readonly forget: number;
  readonly cancel: number;
  /** Somebody else starts a run, or undoes one. */
  readonly others: number;
  /** An older page has the record for a while. */
  readonly older: number;
}

export interface Config {
  readonly own: ReadonlyArray<Given>;
  readonly tab: ReadonlyArray<Given>;
  /** The other tab was closed already, or it closes later. */
  readonly closes: "before" | "later";
  readonly hasRoom: boolean;
  readonly isOurs: boolean;
  /** What the person does later. */
  readonly later: ReadonlyArray<Given>;
  readonly budget: Budget;
  readonly without: ReadonlySet<Guard>;
}

export interface Entry {
  readonly name: string;
  /** The history in which the run began that this entry undoes. */
  readonly undoes?: number;
  /** A run that began in this history. */
  readonly begins?: number;
}

export interface Message {
  readonly name: string;
  readonly what: "edit" | "question";
}

export interface Answer extends Message {
  readonly says: "saved" | "not in the log" | "unknown" | "place_above_head" | "refused";
}

export interface State {
  /** In the order in which the person made them. Those of the other tab are older. */
  readonly items: ReadonlyArray<Item>;
  readonly later: ReadonlyArray<Given>;
  readonly tab: "open" | "closed" | "found";
  readonly hasLooked: boolean;
  /** How many entries the page has. */
  readonly read: number;
  /** So many of them came with the whole canvas. The page sees what became of a run, and no single edit. */
  readonly skipped: number;
  readonly history: number;
  readonly log: ReadonlyArray<Entry>;
  /** The length of the log when its start passed the early edits. */
  readonly passedAt: number | null;
  readonly wire: ReadonlyArray<Message>;
  readonly answers: ReadonlyArray<Answer>;
  readonly left: Budget;
  readonly broken: ReadonlyArray<QueuePromise>;
}
