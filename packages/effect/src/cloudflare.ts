import {
  type Bindings,
  type CloudflareServerOptions,
  cloudflareServer as promiseServer,
  type Person,
} from "@sanguine.build/cloudflare";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { Effect, Layer } from "effect";

import { type Agent, type AnyAgent, type ServicesOf, toPromiseAgent } from "./agent.ts";

export type { Bindings, ObjectNamespace, Person } from "@sanguine.build/cloudflare";

export type { AnyAgent } from "./agent.ts";

type Given<Env extends Bindings> = Omit<
  CloudflareServerOptions<Env>,
  "agents" | "person" | "secrets"
> & {
  readonly person: (request: Request, env: Env) => Effect.Effect<Person | null>;
};

type LayerFor<Services> = [Services] extends [never]
  ? { readonly layer?: Layer.Layer<never, unknown> }
  : { readonly layer: Layer.Layer<Services, unknown> };

export type ServerOptions<
  Env extends Bindings = Bindings,
  Agents extends ReadonlyArray<AnyAgent> = readonly [],
> = Given<Env> & { readonly agents?: Agents } & LayerFor<ServicesOf<Agents>>;

type Complete = Agent<AnyCanvas, unknown, unknown, never> & { readonly canvas: AnyCanvas };

type App<Env extends Bindings> = ReturnType<typeof promiseServer<Env>>;

/**
 * Canvases on Cloudflare: each one is a Durable Object. Export `Canvas` from your Worker, and give
 * every request that begins with `/sanguine/` to `fetch`.
 */
export function cloudflareServer<
  Env extends Bindings,
  const Agents extends ReadonlyArray<AnyAgent> = readonly [],
>(options: ServerOptions<Env, Agents>): App<Env>;

export function cloudflareServer<Env extends Bindings>({
  agents = [],
  layer = Layer.empty,
  person,
  ...others
}: Given<Env> & {
  readonly agents?: ReadonlyArray<Complete>;
  readonly layer?: Layer.Layer<never, unknown>;
}): App<Env> {
  return promiseServer<Env>({
    ...others,
    agents: agents.map((agent) =>
      Effect.runSync(
        toPromiseAgent({
          ...agent,
          run: (canvas) => agent.run(canvas).pipe(Effect.provide(layer)),
        }),
      ),
    ),
    person: (request, env) => Effect.runPromise(person(request, env)),
  });
}
