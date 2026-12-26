import type { Agent as PromiseAgent } from "@sanguine.build/client/agent";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { Effect } from "effect";

import { type OpenCanvas, toOpenCanvas } from "./canvas.ts";

export interface Agent<C extends AnyCanvas, Value, E, R> {
  readonly name: string;
  /** What it does, in the words of the person who starts it. */
  readonly task: string;
  /** It is interrupted when the work should end. */
  run(canvas: OpenCanvas<C>): Effect.Effect<Value, E, R>;
}

/** What `defineAgent` gives, for any canvas. */
export type AnyAgent = Agent<AnyCanvas, unknown, unknown, unknown> & { readonly canvas: AnyCanvas };

export type ServicesOf<Agents extends ReadonlyArray<AnyAgent>> = Effect.Services<
  ReturnType<Agents[number]["run"]>
>;

/** An agent, with the canvas that it works on. */
export const defineAgent = <C extends AnyCanvas, Value, E, R>(
  canvas: C,
  agent: Agent<C, Value, E, R>,
): Agent<C, Value, E, R> & { readonly canvas: C } => ({
  ...{ canvas, name: agent.name, task: agent.task },
  run: (open) => agent.run(open),
});

/** The same agent for the server, with the services that it has here. */
export const toPromiseAgent = <C extends AnyCanvas, Value, E, R>(
  agent: Agent<C, Value, E, R> & { readonly canvas: C },
): Effect.Effect<PromiseAgent<C, Value> & { readonly canvas: C }, never, R> =>
  Effect.map(Effect.context<R>(), (services) => ({
    ...{ canvas: agent.canvas, name: agent.name, task: agent.task },
    run: (open, stopped) =>
      Effect.runPromiseWith(services)(agent.run(toOpenCanvas(open)), { signal: stopped }),
  }));
