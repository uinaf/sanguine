export const people = ["Ann", "Bo"] as const;

export type Person = (typeof people)[number];

export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

export type ByPerson<T> = Readonly<Record<Person, T>>;

/** An entry of the log: `a1` is the first edit of Ann, `b2` the second of Bo, `cutoff` is below. */
export type Entry = string;

/** The entry of a Stop or of a removal. It always hits Bo, as a run of an agent or as a person. */
export const cutoffEntry: Entry = "cutoff";

export type Check = "fence" | "sameBatch" | "closed" | "head";

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a new owner claims before it reads",
  "a server learns that it lost its claim",
  "an edit is saved only when it is stored",
  "a timeout is unknown",
  "one batch is open at a time",
  "fenced is unknown",
  "conflict is unknown",
  "an owner looks for its batch in the log",
  "every attempt must fail before a refusal",
  "a refusal waits for the journal",
  "an old primary cannot answer `renew`",
  "a repeated refusal waits for the journal",
  "a refusal goes only to a connection that is older than the check",
  "unavailable refuses nothing",
  "too large waits for the journal",
  "an unsure batch that is too large ends the claim",
  "the server knows an edit that comes again",
  "the server remembers exact numbers",
  "the server remembers its refusals",
  "the server keeps a refusal that the client has heard",
  "edits are taken in order",
  "the server ignores old connections",
  "the client ignores old connections",
  "entries are applied in order",
  "a client never goes back",
  "a client names its oldest open edit",
  "a client sends its open edits again",
  "a cutoff returns only when stored",
  "a cutoff is an entry",
  "a removed person hears the truth",
  "a removed person gets no later entry",
  "the journal checks the fence",
  "the journal checks the head",
  "the journal knows its last batch",
  "the journal checks the closed door",
] as const;

export type Guard = (typeof guards)[number];

export type Fault = keyof Budget;

export interface Budget {
  readonly crash: number;
  /** A claim while another server still owns the canvas. */
  readonly takeover: number;
  readonly lostAnswer: number;
  /** The same batch is sent again while the first copy is still on its way. */
  readonly copy: number;
  /** The journal stores nothing and says so. */
  readonly failure: number;
  /** The journal says that a batch is too large. `Infinity` is a journal that always says so. */
  readonly tooLarge: number;
  readonly drop: number;
  readonly refusal: number;
}

export interface Config {
  readonly edits: ByPerson<number>;
  readonly budget: Budget;
  readonly cutoff: "none" | "stop" | "removal";
  /** `journal` is the design that J7 rejects: the journal has a door, and `commit` compares it. */
  readonly cutoffIn: "log" | "journal";
  /** The order in which `commit` checks a batch. */
  readonly checks: ReadonlyArray<Check>;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

export interface Request {
  readonly batch: string;
  readonly fence: number;
  readonly expectedHead: number;
  /** What the server knew of the door in the journal. */
  readonly isClosed: boolean;
  /** A request without entries is a `renew`: it only asks whether the claim still holds. */
  readonly entries: ReadonlyArray<Entry>;
  readonly copies: number;
}

export interface Journal {
  readonly fence: number;
  readonly log: ReadonlyArray<Entry>;
  readonly lastBatch: string | null;
  readonly isClosed: boolean;
  readonly requests: ReadonlyArray<Request>;
}

export type Answer = "stored" | "held" | "sameBatch" | "fenced" | "closed" | "conflict";

export interface Refusal {
  readonly entry: Entry;
  /** The connection of the author when the server asked the journal. */
  readonly connection: number;
}

/** What the server decided together. With no entries it only waits for the answer to a `renew`. */
export interface OpenBatch {
  readonly entries: ReadonlyArray<Entry>;
  readonly refusals: ReadonlyArray<Refusal>;
  /** On its way from the journal. Only a batch with refusals can tell this from hearing at once. */
  readonly answer: Answer | null;
  readonly isSentAgain: boolean;
  /** Attempts without the answer `failed`. Counted only when the journal can fail. */
  readonly attempts: number;
}

export interface UpServer {
  readonly phase: "claimed" | "serving";
  readonly fence: number;
  readonly known: ReadonlyArray<Entry>;
  readonly isClosed: boolean;
  /** Tells batches apart that were decided on the same head. */
  readonly decision: number;
  readonly open: OpenBatch | null;
  /** Edits that this server refused. They are not in the log, so a crash forgets them (E4). */
  readonly refused: ReadonlyArray<Entry>;
  /** The connection of each person, 0 for none. */
  readonly connections: ByPerson<number>;
  readonly nextNumber: ByPerson<number>;
}

export type Server = { readonly phase: "down" } | UpServer;

/** Something on its way over one connection, about the edit with this number. */
export type Message = `${number}:${number}`;

export type Result = "open" | "saved" | "refused";

export interface Client {
  readonly at: ServerName | "offline" | "removed";
  readonly connection: number;
  readonly results: ReadonlyArray<Result>;
  readonly entries: ReadonlyArray<Entry>;
  readonly sent: ReadonlyArray<Message>;
  readonly answers: Readonly<Record<"saved" | "refused", ReadonlyArray<Message>>>;
}

export type Cutoff =
  | { readonly tag: "none" }
  | { readonly tag: "asked" }
  | { readonly tag: "returned"; readonly head: number };

/** What happened and leaves no other trace. */
export type Slip =
  | "a late write is stored"
  | "a batch lands on another state than it was decided on"
  | "a client goes back"
  | "a server changes its answer";

export interface State {
  readonly journal: Journal;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly clients: ByPerson<Client>;
  readonly story: {
    readonly cutoff: Cutoff;
    readonly left: Budget;
    readonly slips: ReadonlyArray<Slip>;
  };
}

export const authorOf = (entry: Entry): Person | null => {
  if (entry === cutoffEntry) {
    return null;
  }

  return entry.startsWith("a") ? "Ann" : "Bo";
};

export const numberOf = (entry: Entry): number => Number(entry.slice(1));

export const editOf = (person: Person, number: number): Entry =>
  `${person === "Ann" ? "a" : "b"}${number}`;

export const messageOf = (connection: number, number: number): Message => `${connection}:${number}`;

export const readMessage = (message: Message): { connection: number; number: number } => {
  const colon = message.indexOf(":");

  return {
    connection: Number(message.slice(0, colon)),
    number: Number(message.slice(colon + 1)),
  };
};

export const batchOf = ({ fence, known, decision }: UpServer): string =>
  `${fence}.${known.length}.${decision}`;

export const rivalOf = (name: ServerName): ServerName => (name === "A" ? "B" : "A");

/** The numbers of the edits of this person. */
export const numbersOf = (entries: ReadonlyArray<Entry>, person: Person): ReadonlyArray<number> =>
  entries.flatMap((entry) => (authorOf(entry) === person ? [numberOf(entry)] : []));

export const highestOf = (entries: ReadonlyArray<Entry>, person: Person): number =>
  Math.max(0, ...numbersOf(entries, person));

/** The number of this person's edit that the server takes next. */
export const nextOf = (rules: Rules, server: UpServer, person: Person): number => {
  let number = server.nextNumber[person];

  while (decidesAgain(rules) && server.known.includes(editOf(person, number))) {
    number += 1;
  }

  return number;
};

/**
 * E4: a server decides an edit again when it is not in the log and the server does not remember a
 * refusal. The oldest model took a gap in the stored numbers as a refusal.
 */
export const decidesAgain = (rules: Rules): boolean =>
  rules.has("a refusal waits for the journal") &&
  rules.has("the server remembers exact numbers") &&
  rules.has("the server knows an edit that comes again");

/** Without `renew`, a server repeats a refusal before it takes the next edit. */
export const repeatsAtOnce = (rules: Rules): boolean =>
  rules.has("the server remembers its refusals") && !rules.has("a refusal waits for the journal");

export const eachPerson = <T>(valueOf: (person: Person) => T): ByPerson<T> => ({
  Ann: valueOf("Ann"),
  Bo: valueOf("Bo"),
});

export const knowsCutoff = ({ known, isClosed }: UpServer): boolean =>
  isClosed || known.includes(cutoffEntry);

export const isOwner = ({ journal, servers }: State, name: ServerName): boolean => {
  const server = servers[name];

  return server.phase !== "down" && server.fence === journal.fence;
};

/** The server that waits for the answer to this request. */
export const waiterOf = ({ servers }: State, { batch }: Request): ServerName | null =>
  serverNames.find((name) => {
    const server = servers[name];

    return server.phase === "serving" && server.open !== null && batchOf(server) === batch;
  }) ?? null;

export const newServer = (fence: number): UpServer => ({
  phase: "claimed",
  fence,
  known: [],
  isClosed: false,
  decision: 0,
  open: null,
  refused: [],
  connections: { Ann: 0, Bo: 0 },
  nextNumber: { Ann: 0, Bo: 0 },
});

const connected: Client = {
  at: "A",
  connection: 1,
  results: [],
  entries: [],
  sent: [],
  answers: { saved: [], refused: [] },
};

/** Server A owns an empty canvas, and both people are connected to it. */
export const startOf = ({ budget }: Config): State => ({
  journal: { fence: 1, log: [], lastBatch: null, isClosed: false, requests: [] },
  servers: {
    A: {
      ...newServer(1),
      phase: "serving",
      connections: { Ann: 1, Bo: 1 },
      nextNumber: { Ann: 1, Bo: 1 },
    },
    B: { phase: "down" },
  },
  clients: { Ann: connected, Bo: connected },
  story: { cutoff: { tag: "none" }, left: budget, slips: [] },
});
