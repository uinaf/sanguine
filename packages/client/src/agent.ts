import type { AnyCanvas } from "@sanguine.build/core/define";

import type { OpenCanvas } from "./canvas.ts";

export interface Agent<C extends AnyCanvas, Value> {
  readonly name: string;
  /** What it does, in the words of the person who starts it. */
  readonly task: string;
  /** `stopped` ends when the work should end. */
  run(canvas: OpenCanvas<C>, stopped: AbortSignal): Promise<Value>;
}

/** An agent, with the canvas that it works on. */
export const defineAgent = <C extends AnyCanvas, Value>(
  canvas: C,
  agent: Agent<C, Value>,
): Agent<C, Value> & { readonly canvas: C } => ({
  ...{ canvas, name: agent.name, task: agent.task },
  run: (open, stopped) => agent.run(open, stopped),
});
