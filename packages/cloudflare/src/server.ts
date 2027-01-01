import type { Secrets } from "@sanguine.build/access";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { EndAccess, EndResult, Reached } from "@sanguine.build/room";
import { type AnyAgent, checkAgents, checkNames, Refusal } from "@sanguine.build/server/agents";
import { parse } from "valibot";

import { addressOf, AgentStates, type Asked } from "./asked.ts";
import { openBackend } from "./backend.ts";
import { type CanvasClass, canvasClass } from "./canvas.ts";
import type { ObjectNamespace } from "./platform.ts";

export type { AnyAgent } from "@sanguine.build/server/agents";

export type { ObjectNamespace } from "./platform.ts";

/** The author of everything that this person changes: 1 to 64 bytes. */
export type Person = { readonly id: string };

export type Bindings = {
  readonly CANVAS: ObjectNamespace;
  /** The class `Checker`, from `@sanguine.build/cloudflare/checker`. */
  readonly CHECKER: ObjectNamespace;
};

type ServerOptions = {
  readonly canvases: readonly [AnyCanvas, ...ReadonlyArray<AnyCanvas>];
  readonly agents?: ReadonlyArray<AnyAgent>;
  readonly objectBytes?: number;
};

type WithPeople<Env> = {
  readonly secrets?: undefined;
  readonly person: (request: Request, env: Env) => Person | null | Promise<Person | null>;
};

type WithPasses<Env> = {
  readonly person?: undefined;
  readonly secrets: (env: Env) => Secrets;
};

export type CloudflareServerOptions<Env extends Bindings> = ServerOptions &
  (WithPeople<Env> | WithPasses<Env>);

const ourPath = "/sanguine/";
const agentsPath = `${ourPath}agents`;

const say = (status: number, sentence: string): Response =>
  new Response(`${sentence}\n`, { status });

function pathsOf(canvases: ReadonlyArray<AnyCanvas>): ReadonlyMap<string, string> {
  const paths = new Map(
    canvases.map(({ name }) => [`${ourPath}canvas/${encodeURIComponent(name)}`, name]),
  );

  if (paths.size < canvases.length) {
    throw new Refusal("Two canvases have the same name. Give each definition its own.");
  }

  return paths;
}

/**
 * Canvases on Cloudflare: each one is a Durable Object. Export `Canvas` from your Worker, and give
 * every request that begins with `/sanguine/` to `fetch`.
 */
export function cloudflareServer<Env extends Bindings>({
  canvases,
  agents = [],
  objectBytes,
  person: findPerson,
  secrets,
}: CloudflareServerOptions<Env>) {
  const paths = pathsOf(canvases);

  if (secrets !== undefined && agents.length > 0) {
    throw new Refusal(
      "A server that checks passes cannot have agents yet, because a stopped agent could start again with an old pass (S13, https://github.com/uinaf/sanguine/issues/47).",
    );
  }

  checkAgents({ agents, canvases });

  const byPath = new Map(
    agents.map((agent) => [`${agentsPath}/${encodeURIComponent(agent.name)}`, agent]),
  );

  const ask = (env: Env, asked: Asked, init?: RequestInit): Promise<Response> =>
    env.CANVAS.getByName(asked.canvas).fetch(new Request(addressOf(asked), init));

  async function list(env: Env, person: string): Promise<Response> {
    const names = [...new Set(agents.map(({ canvas }) => canvas.name))];

    const states = new Map(
      await Promise.all(
        names.map(async (canvas) => {
          const answer = await ask(env, { canvas, person });

          return [canvas, parse(AgentStates, await answer.json())] as const;
        }),
      ),
    );

    return Response.json(
      agents.map(({ name, task, canvas }) => ({
        ...{ name, task, canvas: canvas.name },
        ...states.get(canvas.name)?.shift(),
      })),
    );
  }

  const Canvas: CanvasClass<Env> = canvasClass<Env>({
    ...{ canvases, agents, objectBytes },
    passes:
      secrets &&
      ((env) => ({ secrets: secrets(env), watches: true, reach: "network_without_agents" })),
  });

  const backendOf = (env: Env, canvas: string): ReturnType<typeof openBackend> => {
    if (!canvases.some(({ name }) => name === canvas)) {
      throw new Error("There is no such canvas.");
    }

    return openBackend(env.CANVAS);
  };

  return {
    Canvas,
    reached: async (env: Env, canvas: string): Promise<Reached> =>
      backendOf(env, canvas).reached(canvas),
    endAccess: async (env: Env, canvas: string, request: EndAccess): Promise<EndResult> =>
      backendOf(env, canvas).endAccess(canvas, request),
    erase: async (env: Env, canvas: string, ids: ReadonlySet<string>): Promise<void> =>
      backendOf(env, canvas).erase(canvas, ids),
    hide: async (env: Env, canvas: string, ids: ReadonlySet<string>): Promise<void> =>
      backendOf(env, canvas).hide(canvas, ids),
    fetch: async (request: Request, env: Env): Promise<Response> => {
      const { origin, pathname } = new URL(request.url);
      const isUpgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
      const isListing = request.method === "GET" && pathname === agentsPath && !isUpgrade;
      const canvas = isUpgrade ? paths.get(pathname) : undefined;
      const agent = request.method === "POST" ? byPath.get(pathname) : undefined;

      if (canvas === undefined && agent === undefined && !isListing) {
        return isUpgrade
          ? say(403, "There is no such canvas.")
          : say(404, "There is nothing here.");
      }

      if (!isListing && request.headers.get("origin") !== origin) {
        return say(403, "Only a page of this server can do this.");
      }

      if (findPerson === undefined) {
        return canvas === undefined
          ? Response.json([])
          : ask(env, { canvas }, { headers: { upgrade: "websocket" } });
      }

      const person = await findPerson(request, env);

      if (person === null) {
        return say(403, "This server does not know you.");
      }

      checkNames([person.id], "a person", "people");

      if (canvas !== undefined) {
        return ask(env, { canvas, person: person.id }, { headers: { upgrade: "websocket" } });
      }

      return agent === undefined
        ? list(env, person.id)
        : ask(
            env,
            { canvas: agent.canvas.name, person: person.id, agent: agent.name },
            { method: "POST" },
          );
    },
  };
}
