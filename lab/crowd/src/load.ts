import { number, object, picklist, string, union, null_ } from "valibot";

/** Who made an edit: a person whose edits are timed, one of the others, or an agent. */
export type Who = "timed" | "person" | "agent";

export type Plan = {
  readonly host: "node" | "workerd";
  readonly cards: number;
  readonly cardBytes: number;
  readonly seconds: number;
  readonly people: number;
  readonly timed: number;
  /** The first `timedWithAgent` of the timed people have an agent, and then the others in their order. */
  readonly timedWithAgent: number;
  readonly agents: number;
  readonly agentsAre: "inside" | "outside";
  readonly viewers: number;
  readonly personEveryMs: number;
  readonly agentEveryMs: number;
  readonly agentCards: readonly [number, number];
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
};

export const MadeLine = object({
  mark: number(),
  cards: number(),
  who: picklist(["timed", "person", "agent"]),
  at: number(),
  end: string(),
  ms: union([number(), null_()]),
});

const perSecond = { people: 38, agents: 44 };

/** The load of the goal: 50 people, 20 agents and 200 viewers. */
export const goal: Plan = {
  ...{ host: "node", cards: 10_000, cardBytes: 24, seconds: 600 },
  ...{ people: 50, timed: 5, timedWithAgent: 3, agents: 20, agentsAre: "inside", viewers: 200 },
  personEveryMs: (50 / perSecond.people) * 1000,
  agentEveryMs: (20 / perSecond.agents) * 1000,
  agentCards: [20, 80],
  isTiny: false,
};

export const tiny: Plan = {
  ...goal,
  ...{ cards: 60, seconds: 5, people: 3, timed: 2, timedWithAgent: 1, agents: 1, viewers: 3 },
  ...{ personEveryMs: 200, agentEveryMs: 400, agentCards: [2, 6], isTiny: true },
};

const authors = 1000;
const kinds = { person: 0, agent: 500 };

/** Every edit moves its cards to an `x` that no other edit uses. So the log says which edit it was. */
export const markOf = (kind: keyof typeof kinds, author: number, turn: number): number =>
  (turn + 1) * authors + kinds[kind] + author;

export const agentName = (at: number): string => `Agent ${at}`;
export const personName = (at: number): string => `p${at}`;

/** The turns of an author have equal lengths, and each edit comes at a random moment of its own. */
export const movesAt = (everyMs: number, turn: number, random: number): number =>
  (turn + random) * everyMs;

export const sizeOf = (kind: "person" | "agent", { agentCards }: Plan, random: number): number => {
  const [least, most] = kind === "agent" ? agentCards : [1, 1];

  return least + Math.floor(random * (most - least + 1));
};

/** The people who have an agent: some of the timed ones, and then those that nobody times. */
export function ownersOf({ people, timed, timedWithAgent, agents }: Plan): ReadonlyArray<number> {
  const all = Array.from({ length: people }, (_, at) => at);

  return all.filter((at) => at < timedWithAgent || at >= timed).slice(0, agents);
}

export const turnsOf = (everyMs: number, { seconds }: Pick<Plan, "seconds">): number =>
  Math.floor((seconds * 1000) / everyMs);

/** How many edits everybody together has to make. */
export function wantedOf(plan: Plan) {
  return {
    people: plan.people * turnsOf(plan.personEveryMs, plan),
    agents: plan.agents * turnsOf(plan.agentEveryMs, plan),
  };
}
