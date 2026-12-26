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
} from "valibot";

import { MadeLine } from "./load.ts";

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
});

export const HostGiven = object({ plan: PlanGiven, port: number() });

/** What the processes of the crowd tell each other. */
export const Setting = object({
  plan: PlanGiven,
  doors: array(object({ origin: string(), headers: record(string(), string()) })),
});

export const Filled = object({ ids: array(string()), sign: string() });

export const TimedMade = object({
  ...MadeLine.entries,
  hasAgent: boolean(),
  before: number(),
  way: number(),
  after: number(),
});

export const TimedWork = object({
  made: array(TimedMade),
  late: object({ most99: number(), longest: number() }),
  deaf: object({ half: number(), most99: number(), longest: number() }),
});

export const Head = object({ position: number(), closes: number(), again: number() });

export const CrowdWork = object({ made: array(MadeLine) });

export const CrowdSeen = object({
  pictures: array(string()),
  behind: number(),
  closes: number(),
  again: number(),
  waits: number(),
});

export const TimedSeen = object({
  pictures: array(string()),
  stored: array(object({ mark: number(), position: number(), cards: number() })),
  picture: string(),
  freshPicture: string(),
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
