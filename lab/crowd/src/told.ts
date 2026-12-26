import {
  array,
  boolean,
  type InferOutput,
  looseObject,
  number,
  object,
  optional,
  picklist,
  record,
  string,
  tuple,
  union,
  nullable,
} from "valibot";

import { faults } from "./load.ts";

const MadeGiven = object({
  mark: number(),
  cards: number(),
  who: picklist(["timed", "person", "agent"]),
  at: number(),
  end: string(),
  ms: nullable(number()),
  sentMs: nullable(number()),
});

const PlanGiven = object({
  host: picklist(["node", "workerd"]),
  cards: number(),
  cardBytes: number(),
  seconds: number(),
  seed: number(),
  people: number(),
  timed: number(),
  timedWithAgent: number(),
  agents: number(),
  agentsAre: picklist(["inside", "outside"]),
  viewers: number(),
  personEveryMs: number(),
  agentEveryMs: number(),
  agentCards: tuple([number(), number()]),
  isTiny: boolean(),
  fault: optional(picklist(faults)),
});

export const HostGiven = object({ plan: PlanGiven, port: number() });

/** What the processes of the crowd tell each other. */
export const Setting = object({
  plan: PlanGiven,
  doors: array(object({ origin: string(), headers: record(string(), string()) })),
});

export const Filled = object({ ids: array(string()), sign: string() });

export const TimedMade = object({
  ...MadeGiven.entries,
  hasAgent: boolean(),
});

export const TimedWork = object({
  made: array(TimedMade),
  late: object({ most99: number(), longest: number() }),
  deaf: object({ half: number(), most99: number(), longest: number() }),
});

/** When everybody begins, in milliseconds since 1970. */
export const Start = object({ from: number() });

const Gone = array(object({ name: string(), lost: number() }));

export const Head = object({ position: number(), gone: Gone, again: number() });

export const CrowdWork = object({ made: array(MadeGiven) });

const Shown = object({ isAtTheEnd: boolean(), received: number(), picture: string() });

export const CrowdSeen = object({
  pages: array(Shown),
  behind: number(),
  gone: Gone,
  again: number(),
  waits: number(),
});

export const TimedSeen = object({
  pages: array(Shown),
  stored: array(
    object({
      mark: number(),
      position: number(),
      cards: number(),
      isAsPlanned: boolean(),
    }),
  ),
  last: number(),
  pictures: array(string()),
  changedAt: number(),
  heard: number(),
  kept: number(),
});

export const Given = optional(union([string(), looseObject({})]));

export const Call = object({ id: number(), name: string(), given: Given });

export type Given = InferOutput<typeof Given>;

export type Setting = InferOutput<typeof Setting>;

export type TimedMade = InferOutput<typeof TimedMade>;

export type TimedWork = InferOutput<typeof TimedWork>;

export type TimedSeen = InferOutput<typeof TimedSeen>;

export type CrowdSeen = InferOutput<typeof CrowdSeen>;
