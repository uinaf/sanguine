import { number, object, string } from "valibot";

/** Who made an edit: a person whose edits are timed, one of the others, or an agent. */
export type Who = "timed" | "person" | "agent";

export const faults = ["drop", "refuse", "silent", "idle", "small", "away", "late"] as const;

/**
 * `drop`: the server says that it saved an edit, and drops it. `refuse`: it refuses an edit of a person at
 * once. `silent`: an agent never hears about one of its edits. `idle`: one agent does nothing. `small`: an
 * agent leaves a card out. `away`: a viewer leaves during the work, comes back and catches up.
 * `late`: the reader of the log and all viewers with a core get everything later than
 * anybody waits.
 */
export type Fault = (typeof faults)[number];

export type Plan = {
  readonly host: "node" | "workerd";
  readonly cards: number;
  readonly cardBytes: number;
  readonly seconds: number;
  /** The same seed gives the same list of edits. */
  readonly seed: number;
  readonly people: number;
  readonly timed: number;
  /** The first `timedWithAgent` of the timed people have an agent, and then the others in their order. */
  readonly timedWithAgent: number;
  readonly agents: number;
  readonly agentsAre: "inside" | "outside";
  readonly viewers: number;
  /** Edits a second, from all people together and from all agents together. */
  readonly perSecond: { readonly people: number; readonly agents: number };
  readonly agentCards: readonly [number, number];
  /** A planted mistake, which the crowd must find. */
  readonly fault?: Fault | undefined;
  /** A tiny crowd shows that the crowd works. It judges no time and no rate. */
  readonly isTiny: boolean;
};

/** One edit, as the one who made it saw it. `ms` is null while it has no answer. */
export type Made = {
  readonly mark: number;
  readonly cards: number;
  readonly who: Who;
  readonly at: number;
  readonly end: string;
  readonly ms: number | null;
  /** From `at` until it went out. It is null when it never did, and 0 where only the call is seen. */
  readonly sentMs: number | null;
};

/** An agent inside the server prints this before it sends an edit, and `MadeLine` when it has its answer. */
export const StartLine = object({ mark: number(), cards: number(), at: number() });

export const MadeLine = object({ mark: number(), end: string(), ms: number() });

/** The load of the goal: 50 people, 20 agents and 200 viewers. */
export const goal: Plan = {
  ...{ host: "node", cards: 10_000, cardBytes: 24, seconds: 600, seed: 42 },
  ...{ people: 50, timed: 5, timedWithAgent: 3, agents: 20, agentsAre: "inside", viewers: 200 },
  perSecond: { people: 38, agents: 44 },
  agentCards: [20, 80],
  isTiny: false,
};

export const tiny: Plan = {
  ...goal,
  ...{ cards: 60, seconds: 5, people: 3, timed: 2, timedWithAgent: 1, agents: 1, viewers: 4 },
  ...{ perSecond: { people: 15, agents: 2 }, agentCards: [2, 6], isTiny: true },
};

export const agentName = (at: number): string => `Agent ${at}`;
export const personName = (at: number): string => `p${at}`;

/** The people who have an agent: some of the timed ones, and then those that nobody times. */
export function ownersOf({ people, timed, timedWithAgent, agents }: Plan): ReadonlyArray<number> {
  const all = Array.from({ length: people }, (_, at) => at);

  return all.filter((at) => at < timedWithAgent || at >= timed).slice(0, agents);
}

/** How many edits everybody together has to make. */
export function wantedOf({ perSecond, seconds }: Plan) {
  const wanted = { people: perSecond.people * seconds, agents: perSecond.agents * seconds };

  if (!Number.isSafeInteger(wanted.people) || !Number.isSafeInteger(wanted.agents)) {
    throw new Error("the plan has a part of an edit");
  }

  return wanted;
}

/** The part of one author. All parts together give the whole, and no two differ by more than one edit. */
export const partOf = (whole: number, among: number, author: number): number =>
  Math.floor(((author + 1) * whole) / among) - Math.floor((author * whole) / among);
