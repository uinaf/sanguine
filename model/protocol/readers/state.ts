/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "the server sends no more than the window",
  "nobody can guess a mark",
  "each connection has marks of its own",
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
  /** The server adds a mark when it has sent this much since the last one. */
  readonly markAfter: number;
  readonly drop: number;
  readonly removal: number;
  /** How often the page names a mark that did not come on this connection, or an old one again. */
  readonly lie: number;
  readonly without: ReadonlySet<Guard>;
}

export type Message =
  | { readonly tag: "part"; readonly entry: number; readonly part: number; readonly size: number }
  | { readonly tag: "mark"; readonly at: number }
  | { readonly tag: "saved" }
  | { readonly tag: "refused" };

/** `at` is how much the server had sent when it made the mark. */
export interface Echo {
  readonly at: number;
  readonly from: "this connection" | "a guess" | "another tab";
}

export type Told = "not yet" | "due" | "told";

/** What the server knows about the one connection. */
export interface Connection {
  /** The next part to send. */
  readonly entry: number;
  readonly part: number;
  readonly sent: number;
  /** What was sent at the newest mark, and at the newest one that came back. */
  readonly marked: number;
  readonly confirmed: number;
  readonly saved: Told;
  readonly refused: Told;
}

export interface Page {
  readonly applied: number;
  readonly parts: number;
  /** The newest mark that it read. */
  readonly mark: number;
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
  readonly up: ReadonlyArray<Echo>;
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
  page: { applied: 0, parts: 0, mark: 0, hasSaved: false, hasRefused: false },
  left: { drop, removal, lie },
  slips: [],
});
