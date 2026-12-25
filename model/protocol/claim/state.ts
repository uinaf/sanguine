export const serverNames = ["A", "B"] as const;

export type ServerName = (typeof serverNames)[number];

/** One start of a server, such as `B2`. A server that starts again knows nothing of the time before. */
export type Process = string;

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "giving back looks at the fence",
  "giving back looks at the history",
  "giving back raises the fence",
  "giving back keeps the id of the claim",
  "the row keeps the id of the claim",
  "each claim raises the fence",
  "a claim for a Stop is held until the Stop is stored",
  "extending looks at the fence",
  "extending skips a locked row",
  "a server claims before it reads",
  "a server closes its connections before it gives back",
  "a server that hears of its own claim asks again with its fence",
  "a server takes an answer that comes late",
  "a server ignores answers about an older fence",
] as const;

export type Guard = (typeof guards)[number];

/** A claim lasts so many ticks. */
export const life = 2;

/** A commit holds the lock of its row for so many ticks at most, which is longer than a claim. */
export const lockLife = life + 1;

export interface Budget {
  readonly crash: number;
  /** A server stops as planned. */
  readonly stop: number;
  /** A call or its answer is late, is lost or comes twice. */
  readonly trouble: number;
  /** A commit holds the lock of its row. */
  readonly hang: number;
  readonly restore: number;
  /** A server decides to refuse the edit of Ann. */
  readonly refusal: number;
}

export interface Config {
  readonly budget: Budget;
  /** Each server here gets a request for a Stop. */
  readonly stops: ReadonlyArray<ServerName>;
  /** Each answer to a claim of this server comes in the tick after the question. */
  readonly slow: ServerName | null;
  /** A second canvas, which A owns too. */
  readonly hasOther: boolean;
  /** A stop as planned does not wait for the answer to the last batch. */
  readonly isHasty: boolean;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

export interface Fence {
  readonly history: number;
  readonly fence: number;
}

export type Call =
  | {
      readonly kind: "claim";
      readonly by: Process;
      readonly id: string;
      readonly isForStop: boolean;
      /** The claim that this process has, by the answer to its last question. Case 1 of O9. */
      readonly again: Fence | null;
    }
  | (Fence & { readonly kind: "extend" | "giveBack"; readonly by: Process })
  | (Fence & { readonly kind: "commit"; readonly by: Process; readonly what: "edit" | "Stop" });

export type Answer =
  | (Fence & { readonly tag: "claimed" })
  /** `living` is the claim that lives, or null when nobody owns the canvas. */
  | { readonly tag: "held"; readonly living: (Fence & { readonly by: Process }) | null }
  | { readonly tag: "extended" | "busy" | "lost" | "stored" | "fenced" | "conflict" | "done" };

/** The answer to a claim that is still on its way. */
export interface LateAnswer {
  readonly to: Process;
  readonly id: string;
  readonly answer: Answer;
  /** It has to arrive before the next tick. */
  readonly isDue: boolean;
}

/** What the database knows of the canvas. */
export interface Row extends Fence {
  readonly owner: Process | null;
  readonly left: number;
  readonly isForStop: boolean;
  /** The id of the last claim that succeeded. */
  readonly claim: string | null;
  /** Nobody gave the canvas back or restored it since that claim. */
  readonly isClaimNewest: boolean;
  /** The batch with the edit of Ann. */
  readonly stored: string | null;
  readonly lock: { readonly call: Call; readonly left: number } | null;
}

export type Server =
  | { readonly phase: "down"; readonly run: number }
  | {
      readonly phase: "asking";
      readonly run: number;
      readonly id: string;
      /** It asked since the last tick, or it pauses. */
      readonly hasAsked: boolean;
      /** What the server read before it asked. Only a server that reads too early has this. */
      readonly read: string | null | "nothing yet";
      readonly again: Fence | null;
    }
  | (Fence & {
      readonly phase: "owner" | "closing" | "closed" | "gave back";
      readonly run: number;
      readonly hasExtended: boolean;
      /** The log has the edit of Ann, as far as this server knows. */
      readonly knowsEdit: boolean;
      /** Its batch has no answer yet. */
      readonly batch: "edit" | "Stop" | null;
    });

export type Owner = Extract<Server, { readonly hasExtended: boolean }>;

export interface Client {
  readonly at: ServerName | "offline";
  readonly heard: { readonly what: "saved" | "refused"; readonly history: number } | null;
}

export interface State {
  readonly row: Row;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly client: Client;
  readonly stops: ReadonlyArray<ServerName>;
  readonly calls: ReadonlyArray<Call>;
  readonly answers: ReadonlyArray<LateAnswer>;
  /** The claim that somebody gave back, until the next claim succeeds. */
  readonly givenBack: string | null;
  /** The ticks until the claim of A on its second canvas runs out. */
  readonly otherLeft: number | null;
  /** How long nobody may own the canvas while somebody asks for it. Null while somebody owns it. */
  readonly wait: number | null;
  readonly broken: string | null;
  readonly left: Budget;
}

export const processOf = (name: ServerName, { run }: Server): Process => `${name}${run}`;

export const nameOf = (process: Process): ServerName => (process.startsWith("A") ? "A" : "B");

/** Server A owns the canvas with fence 2, and the backup has fence 1. */
export const startOf = ({ stops, hasOther, budget }: Config): State => ({
  row: {
    history: 1,
    fence: 2,
    owner: "A1",
    left: life,
    isForStop: false,
    claim: "A1.1",
    isClaimNewest: true,
    stored: null,
    lock: null,
  },
  servers: {
    A: {
      phase: "owner",
      run: 1,
      history: 1,
      fence: 2,
      hasExtended: true,
      knowsEdit: false,
      batch: null,
    },
    B: {
      phase: "asking",
      run: 1,
      id: "B1.1",
      hasAsked: false,
      read: "nothing yet",
      again: null,
    },
  },
  client: { at: "A", heard: null },
  stops,
  calls: [],
  answers: [],
  givenBack: null,
  otherLeft: hasOther ? life : null,
  wait: null,
  broken: null,
  left: budget,
});

/** Whether a server that runs has the newest claim and knows it. */
export const isOwned = ({ row, servers }: State): boolean =>
  serverNames.some((name) => {
    const server = servers[name];

    return (
      (server.phase === "owner" || server.phase === "closing") &&
      row.owner === processOf(name, server) &&
      server.fence === row.fence &&
      server.history === row.history
    );
  });
