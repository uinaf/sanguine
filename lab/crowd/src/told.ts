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
  perSecond: object({ people: number(), agents: number() }),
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
  answeredMs: nullable(number()),
  ...MadeGiven.entries,
  hasAgent: boolean(),
});

const Samples = object({
  at: array(number()),
  who: array(
    object({
      name: string(),
      applied: array(number()),
      received: array(number()),
    }),
  ),
});

export const TimedWork = object({
  made: array(TimedMade),
  samples: Samples,
  late: object({ most99: number(), longest: number() }),
  deaf: object({ half: number(), most99: number(), longest: number() }),
});

/** When everybody begins, in milliseconds since 1970. */
export const Start = object({ from: number() });

/** The entry of the last edit before the kill. The server itself gave this position. */
export const Head = object({ position: number(), at: number() });

const Back = object({ mark: number(), at: number() });

const Shown = object({
  name: string(),
  applied: number(),
  received: number(),
  isSaved: boolean(),
  picture: string(),
});

export const Settled = object({
  unobserved: boolean(),
  tookMs: number(),
  backs: array(Back),
  late: array(string()),
  pages: array(Shown),
  gone: array(object({ name: string(), lost: number() })),
  again: number(),
  waits: number(),
});

export const CrowdWork = object({ made: array(MadeGiven), samples: Samples });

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
  savedAt: array(number()),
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

export type Settled = InferOutput<typeof Settled>;

export type Samples = InferOutput<typeof Samples>;

export type Back = InferOutput<typeof Back>;

export type Shown = InferOutput<typeof Shown>;
