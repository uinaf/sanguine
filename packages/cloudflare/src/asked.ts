import { array, boolean, type InferOutput, nullable, number, object, string } from "valibot";

/**
 * What the Worker asks an object. It stands in an address that only the Worker makes, so nothing that a
 * browser sent can say who somebody is.
 */
export type Asked = {
  readonly canvas: string;
  /** Missing only when the object checks the pass of the page itself. */
  readonly person?: string | undefined;
  readonly agent?: string | undefined;
};

/** For each agent of the canvas, in the order of the option `agents`. */
export const AgentStates = array(object({ isWorking: boolean(), run: nullable(number()) }));

export type AgentState = InferOutput<typeof AgentStates>[number];

/** What the backend of the app sends to end the access of a person. */
export const AskedEnd = object({
  ...{ personId: string(), by: string(), endsRuns: boolean() },
  requestId: array(number()),
});

/** The ids of all objects that are hidden from now on, or that are erased. */
export const AskedObjects = array(string());

export const backendPaths = {
  ...{ reached: "/reached", endAccess: "/end-access", hide: "/hide", erase: "/erase" },
} as const;

export function addressOf({ canvas, person, agent }: Asked, path = "/"): string {
  const asked = new URLSearchParams({ canvas });

  if (person !== undefined) {
    asked.set("person", person);
  }

  if (agent !== undefined) {
    asked.set("agent", agent);
  }

  return `https://canvas.invalid${path}?${asked}`;
}

export function readAsked(address: string): Asked {
  const asked = new URL(address).searchParams;
  const canvas = asked.get("canvas");

  if (canvas === null) {
    throw new Error("only the Worker of the canvas may ask this object");
  }

  return {
    canvas,
    person: asked.get("person") ?? undefined,
    agent: asked.get("agent") ?? undefined,
  };
}
