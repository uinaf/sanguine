export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** Two pages. The second one has a copy of the device of the first, or takes over its closed tab. */
export const pageNames = ["page 1", "page 2"] as const;

export type PageName = (typeof pageNames)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "an updated page only asks about an incompatible edit",
  "a server looks into the log before it decides",
  "a look-up checks the history",
  "a look-up checks the head",
  "a look-up counts only with what the server has stored since",
  "a server asks for each edit that can be older than its memory",
  "a look-up from before the memory begins is asked again",
  "an edit counts as saved only after `stored`",
  "a server refuses only while its claim holds",
  "the journal takes a batch only from the owner",
  "a group ends before the second copy of an edit",
  "the log goes before a remembered refusal",
  "the log goes before the oldest open edit",
  "the journal stores no edit that it has",
  "the journal names the edits that it has",
  "after `known` a server decides one edit at a time",
  "an edit made above the head is refused",
  "an edit that can be in the deleted part is not decided",
  "an edit that is found was saved, also before the start",
  "the position of a restore counts",
  "every restore counts",
  "an edit id goes only after the start of the log has passed it",
  "an edit keeps its id on every try",
  "an entry outranks an earlier answer",
  "an answer counts only for the newest number of the edit",
  "a page asks again after each new connection",
  "a server ignores old connections",
  "an edit above the known head waits for `stored`",
] as const;

export type Guard = (typeof guards)[number];

export interface Budget {
  readonly crash: number;
  /** A claim while another server still thinks that it owns the canvas. */
  readonly takeover: number;
  /** A page loses its connection, and with it the answer. */
  readonly drop: number;
  /** The device is copied, and a second page opens from the copy. */
  readonly copyDevice: number;
  readonly sendAgain: number;
  /** Page 1 saves another edit, which moves its oldest open edit. */
  readonly otherEdit: number;
  /** The owner forgets every client. */
  readonly forget: number;
  /** A copy of the database stops to follow. It is also the backup. */
  readonly oldCopy: number;
  readonly restore: number;
  readonly goBack: number;
  /** How often the start of the log moves by one entry. */
  readonly cut: number;
  /** The primary database is gone, and a standby takes its place. */
  readonly failover: number;
  /** A server drops the oldest edit id that it remembers. */
  readonly dropId: number;
}

export type Fault = keyof Budget;

export interface Config {
  readonly updated?: boolean;
  readonly copiedBeforeUpdate?: boolean;
  /** Both need that Bo has made the card. An object can be created only while it does not exist. */
  readonly edit: "creates an object" | "sets a field";
  /** The position that the edit names as its origin. A false one is above the head. */
  readonly madeAt: number;
  readonly before: ReadonlyArray<Entry>;
  /** What Bo saves, in this order. */
  readonly others: ReadonlyArray<Entry>;
  readonly canAskOldCopy: boolean;
  /** A read of the primary shows a batch before a standby has it. */
  readonly hasStandby: boolean;
  /**
   * The server asks the journal also while a batch is open, and hears the answer later. It decides with
   * this answer and with the edit ids of what it has stored itself. Without this, it looks and decides
   * in one step, which is one of the orders that can happen here too.
   */
  readonly looksBeside: boolean;
  readonly budget: Budget;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

/**
 * `card` is what the edit needs. `delete` takes the new object away. `note` changes nothing here.
 * `edit @1` is the edit, made at position 1. `other 2` is another edit of page 1, whose oldest open
 * edit was 2. `forget` forgets every client.
 */
export type Entry = "card" | "delete" | "note" | "forget" | `edit @${number}` | `other ${number}`;

export type Log = ReadonlyArray<Entry>;

/** What one copy of the database has. */
export interface Copy {
  readonly history: number;
  readonly fence: number;
  /** Everything that was ever saved, also before the start. So it is the truth. */
  readonly log: Log;
  readonly start: number;
  /** The first entry whose edit id is still there. */
  readonly firstId: number;
  /** For each history before this one, the position to which the canvas went back. */
  readonly backTo: ReadonlyArray<number>;
}

export interface Message {
  readonly page: PageName;
  readonly connection: number;
  readonly server: ServerName;
  readonly number: number;
  readonly kind: "edit" | "question";
  readonly madeAt: number;
}

export interface Request {
  readonly history: number;
  readonly fence: number;
  readonly head: number;
  /** Two only when a group has the same edit twice. */
  readonly madeAt: ReadonlyArray<number>;
}

export interface Journal extends Copy {
  readonly requests: ReadonlyArray<Request>;
  /** The batch at the end of the log that no standby has yet. */
  readonly unsure: Request | null;
}

/** What a server waits for. */
export type Open =
  | {
      readonly tag: "batch";
      readonly request: Request;
      readonly messages: ReadonlyArray<Message>;
      /** The second copy in one group, which the core refused, because the object exists. */
      readonly refused: Message | null;
    }
  | { readonly tag: "refusal"; readonly message: Message };

export interface UpServer {
  readonly phase: "serving";
  readonly history: number;
  readonly fence: number;
  readonly log: Log;
  /** The restores that its claim named. */
  readonly backTo: ReadonlyArray<number>;
  readonly open: Open | null;
  /** The numbers that it refused. Both pages have the same client id. */
  readonly refused: ReadonlyArray<number>;
  /** The newest connection of each page that arrived here. */
  readonly connections: Readonly<Record<PageName, number>>;
  /** It remembers the edit id of each entry after this position, and of no other. */
  readonly knowsAfter: number;
  /** Look-ups that are not used yet. */
  readonly looked: ReadonlyArray<Looked>;
  readonly isCareful: boolean;
}

export type Server = { readonly phase: "down" } | UpServer;

export interface Looked {
  readonly message: Message;
  /** The head that the server had when it asked. */
  readonly from: number;
  /** Null while the journal has not answered. */
  readonly result: LookUp | null;
}

export interface LookUp {
  readonly position: number | null;
  readonly start: number;
  readonly head: number;
}

/** What the page shows about its edit. */
export type View = "open" | "checking" | "refused" | "not in the log" | "saved" | "unknown";

export interface Page {
  readonly at: ServerName | null;
  readonly connection: number;
  readonly number: number;
  readonly nextNumber: number;
  readonly madeAt: number;
  readonly view: View;
  /** The canvas that it loaded has every entry up to here, but it saw none of them. */
  readonly loadedAt: number;
}

/** What happened and leaves no other trace. */
export type Slip =
  | "an updated page sends an incompatible edit"
  | "a page hears `refused`, although the log has the edit"
  | "a page hears that the edit is not in the log, but it is"
  | "a page hears `saved`, but the canvas does not have the edit"
  | "a page hears `unknown`, although the log has the edit"
  | "a server learns only from `known` that the log has the edit"
  | "an edit is stored that its page has given up"
  | "an edit that a page calls saved is gone with the primary";

export interface State {
  readonly journal: Journal;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly pages: Readonly<Record<PageName, Page | null>>;
  readonly messages: ReadonlyArray<Message>;
  readonly story: {
    readonly oldCopy: Copy | null;
    readonly othersSaved: number;
    readonly left: Budget;
    readonly slips: ReadonlyArray<Slip>;
  };
}

export const isEdit = (entry: Entry): boolean => entry.startsWith("edit");

export const newServer = (
  { looksBeside }: Pick<Config, "looksBeside">,
  { history, fence, log, backTo }: Copy,
): UpServer => ({
  phase: "serving",
  history,
  fence,
  log,
  backTo,
  open: null,
  refused: [],
  connections: { "page 1": 0, "page 2": 0 },
  knowsAfter: looksBeside ? log.length : 0,
  looked: [],
  isCareful: false,
});

/** Server A owns the canvas. Page 1 has made its edit and has never been connected since. */
export const startOf = (config: Config): State => {
  const { budget, before, madeAt } = config;
  const copy: Copy = { history: 1, fence: 1, log: before, start: 1, firstId: 1, backTo: [] };

  const page: Page = {
    at: null,
    connection: 0,
    number: 1,
    nextNumber: 2,
    madeAt,
    view: "open",
    loadedAt: before.length,
  };

  return {
    journal: { ...copy, requests: [], unsure: null },
    servers: { A: newServer(config, copy), B: { phase: "down" } },
    pages: {
      "page 1": config.updated ? { ...page, view: "checking" } : page,
      "page 2": config.copiedBeforeUpdate ? page : null,
    },
    messages: [],
    story: { oldCopy: null, othersSaved: 0, left: budget, slips: [] },
  };
};
