import type { AnyCanvas } from "@sanguine.build/core/define";
import { type AnyAgent, checkAgents, checkNames, Refusal } from "@sanguine.build/server/agents";
import { parse } from "valibot";

import { addressOf, AgentStates, type Asked } from "./asked.ts";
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

export type CloudflareServerOptions<Env extends Bindings> = {
  /** The id of each canvas is the name of its definition. */
  readonly canvases: readonly [AnyCanvas, ...ReadonlyArray<AnyCanvas>];
  /** Each begins only when a person asks for it on the page, and works in the object of its canvas. */
  readonly agents?: ReadonlyArray<AnyAgent>;
  /**
   * What Cloudflare gives one object: 1 GB on the Free plan, which is the default. On a paid plan, set
   * `10_000_000_000`. An object cannot ask for it. Saving stops a little before, and the canvas can still be read.
   */
  readonly objectBytes?: number;
  /**
   * Says who sent this request, and is asked for each one. `null` refuses it. Whoever gets an id here
   * can read and change every canvas of this server.
   */
  readonly person: (request: Request, env: Env) => Person | null | Promise<Person | null>;
};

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
}: CloudflareServerOptions<Env>) {
  const paths = pathsOf(canvases);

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

  const Canvas: CanvasClass = canvasClass({ canvases, agents, objectBytes });

  return {
    Canvas,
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
