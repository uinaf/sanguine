import { array, boolean, type InferOutput, number, object, picklist, string } from "valibot";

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
});

export type Sight = InferOutput<typeof Sight>;

export const Commands = array(object({ name: string(), label: string(), says: string() }));

export const Problem = object({ problem: string() });
