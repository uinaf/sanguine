/** `A2` is a second process with the name and the address of `A`, as in a rolling update. */
export const serverNames = ["A", "A2", "B"] as const;

export type ServerName = (typeof serverNames)[number];

export const people = ["Ann", "Bo"] as const;

export type Person = (typeof people)[number];

/** Each guard is a sentence of the rules. A case takes some of them out. */
export const guards = [
  "a claim is held while it lives",
  "a server that finds no owner waits for a missed renewal",
  "a server that restarts waits like any other",
  "a claim for a Stop is held until the Stop is stored",
  "the timer extends a claim for a Stop",
  "only the owner claims again at once",
] as const;

export type Guard = (typeof guards)[number];

export interface Budget {
  readonly crash: number;
  /** The owner gives the canvas back, and goes on without it. */
  readonly giveBack: number;
  /** The core of the owner traps, and the owner claims again. */
  readonly trap: number;
  /** An owner that is alive renews too late. */
  readonly stall: number;
}

export interface Config {
  readonly servers: ReadonlyArray<ServerName>;
  /** The servers reach each other. A server that does not finds each address closed. */
  readonly isConnected: boolean;
  /** Each server here gets a request for a Stop or a removal. */
  readonly stops: ReadonlyArray<ServerName>;
  readonly budget: Budget;
  readonly without: ReadonlySet<Guard>;
}

export interface Rules extends Config {
  readonly has: (guard: Guard) => boolean;
}

/** `lost` is a server that thinks that it owns the canvas. */
export type Server = "down" | "idle" | "owner" | "lost";

/** The claim in the database. The time is only what others can see of it. */
export interface Claim {
  readonly owner: ServerName | null;
  readonly age: "renewed" | "missed a renewal" | "over";
  readonly isForStop: boolean;
}

export interface Client {
  readonly at: ServerName | "offline";
  readonly isSaved: boolean;
}

export interface State {
  readonly claim: Claim;
  readonly servers: Readonly<Record<ServerName, Server>>;
  readonly clients: Readonly<Record<Person, Client>>;
  /** The servers whose Stop is not stored. */
  readonly stops: ReadonlyArray<ServerName>;
  readonly left: Budget;
}

/** Server A owns the canvas, and Ann is connected to it. Bo is on his way. */
export const startOf = ({ servers, stops, budget }: Config): State => ({
  claim: { owner: "A", age: "renewed", isForStop: false },
  servers: {
    A: "owner",
    A2: servers.includes("A2") ? "idle" : "down",
    B: servers.includes("B") ? "idle" : "down",
  },
  clients: { Ann: { at: "A", isSaved: false }, Bo: { at: "offline", isSaved: false } },
  stops,
  left: budget,
});
