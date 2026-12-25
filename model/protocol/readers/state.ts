/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "the server sends no more than the window",
  "a socket that is full gets nothing",
  "a saved edit is told before the next part",
  "a refusal waits for the entries before it",
  "the right to read is checked before each part",
  "a page goes on after its last whole entry",
] as const;

export type Guard = (typeof guards)[number];

export interface Config {
  /** The entries of the log, each as the sizes of its parts. */
  readonly entries: ReadonlyArray<ReadonlyArray<number>>;
  /** The page's own edit becomes this entry. */
  readonly savedAt: number;
  /** Another edit of the page is refused, because of this entry. */
  readonly refusedAt: number;
  readonly window: number;
  /** How much the network and the system under the socket hold. The server can not see it. */
  readonly network: number;
  /** The page confirms when it has read this much since the last time. */
  readonly confirmAfter: number;
  readonly drop: number;
  readonly removal: number;
  /** The page confirms what it did not read, or more than there was. */
  readonly lie: number;
  /** A confirmation above what was sent ends the connection. */
  readonly endsOnLie: boolean;
  readonly without: ReadonlySet<Guard>;
}

export type Message =
  | { readonly tag: "part"; readonly entry: number; readonly part: number; readonly size: number }
  | { readonly tag: "saved" }
  | { readonly tag: "refused" };

export type Told = "not yet" | "due" | "told";

/** What the server knows about the one connection. */
export interface Connection {
  /** The next part to send. */
  readonly entry: number;
  readonly part: number;
  readonly sent: number;
  readonly confirmed: number;
  readonly saved: Told;
  readonly refused: Told;
}

export interface Page {
  readonly applied: number;
  readonly parts: number;
  readonly received: number;
  readonly said: number;
  readonly hasSaved: boolean;
  readonly hasRefused: boolean;
}

export type Slip =
  | "a page gets a part that does not follow"
  | "a page hears `refused` before it has the reason"
  | "a part goes out while `saved` waits"
  | "a removed person gets a part of an entry";

export interface State {
  readonly head: number;
  readonly mayRead: boolean;
  readonly connection: Connection | null;
  readonly down: ReadonlyArray<Message>;
  readonly up: ReadonlyArray<number>;
  readonly page: Page;
  readonly left: { readonly drop: number; readonly removal: number; readonly lie: number };
  readonly slips: ReadonlyArray<Slip>;
}

export const startOf = ({ drop, removal, lie }: Config): State => ({
  head: 0,
  mayRead: true,
  connection: null,
  down: [],
  up: [],
  page: { applied: 0, parts: 0, received: 0, said: 0, hasSaved: false, hasRefused: false },
  left: { drop, removal, lie },
  slips: [],
});
