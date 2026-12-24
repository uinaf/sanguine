import {
  array,
  boolean,
  type InferOutput,
  nullable,
  number,
  object,
  optional,
  picklist,
  string,
} from "valibot";

/** What the panel, its page and its commands say to each other. */
export const Sight = object({
  checkout: string(),
  server: picklist(["up", "down"]),
  connections: number(),
  weather: object({
    delayMs: number(),
    isOffline: boolean(),
    losses: object({ edit: number(), answer: number() }),
  }),
  facts: object({
    confirmed: number(),
    waiting: number(),
    waitingInFile: number(),
    refused: number(),
    inFile: number(),
    missing: array(string()),
    changed: array(string()),
    unseen: number(),
  }),
  film: nullable(string()),
});

export type Sight = InferOutput<typeof Sight>;

export const Commands = array(object({ name: string(), label: string(), says: string() }));

export const Problem = object({ problem: string() });

export const Film = object({
  token: string(),
  frames: array(
    object({
      at: number(),
      happened: array(string()),
      people: array(
        object({
          name: string(),
          connection: picklist(["offline", "hello", "live", "stuck", "closed"]),
          cards: array(object({ id: string(), fields: array(string()) })),
          edits: array(string()),
        }),
      ),
      stored: number(),
    }),
  ),
  digest: string(),
  verdict: object({
    title: string(),
    reasons: array(object({ expected: optional(string()), seen: string() })),
  }),
});

export type Film = InferOutput<typeof Film>;

export type Frame = Film["frames"][number];

export const Replayed = object({
  verdict: Film.entries.verdict,
  frames: number(),
  digest: string(),
});
