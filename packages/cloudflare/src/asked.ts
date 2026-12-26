import { array, boolean, type InferOutput, nullable, number, object } from "valibot";

/**
 * What the Worker asks an object. It stands in an address that only the Worker makes, so nothing that a
 * browser sent can say who somebody is.
 */
export type Asked = {
  readonly canvas: string;
  readonly person: string;
  readonly agent?: string | undefined;
};

/** For each agent of the canvas, in the order of the option `agents`. */
export const AgentStates = array(object({ isWorking: boolean(), run: nullable(number()) }));

export type AgentState = InferOutput<typeof AgentStates>[number];

export function addressOf({ canvas, person, agent }: Asked): string {
  const asked = new URLSearchParams({ canvas, person });

  if (agent !== undefined) {
    asked.set("agent", agent);
  }

  return `https://canvas.invalid/?${asked}`;
}

export function readAsked(address: string): Asked {
  const asked = new URL(address).searchParams;
  const [canvas, person] = [asked.get("canvas"), asked.get("person")];

  if (canvas === null || person === null) {
    throw new Error("only the Worker of the canvas may ask this object");
  }

  return { canvas, person, agent: asked.get("agent") ?? undefined };
}
