import { defineAgent } from "@sanguine.build/client/agent";
import { instance, is } from "valibot";

import { Task, Weeks } from "../../server/test/planner.ts";
import { Checker as Shipped } from "../src/checker.ts";
import type { ObjectState } from "../src/platform.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const memories: Array<WeakRef<WebAssembly.Memory>> = [];

const live = () =>
  memories.flatMap((ref, id) => {
    const memory = ref.deref();

    return memory ? [{ id, bytes: memory.buffer.byteLength }] : [];
  });

let peak: ReturnType<typeof live> = [];
let worker: string | undefined;

const inventory = () => ({
  worker: (worker ??= crypto.randomUUID()),
  opened: memories.length,
  live: live(),
  peak,
});

function observe(made: WebAssembly.Instance | WebAssembly.WebAssemblyInstantiatedSource) {
  const { exports } = "instance" in made ? made.instance : made;

  for (const value of Object.values(exports)) {
    if (is(instance(WebAssembly.Memory), value) && !memories.some((ref) => ref.deref() === value)) {
      memories.push(new WeakRef(value));
    }
  }

  const current = live();

  if (current.length > peak.length) {
    peak = current;
  }
}

WebAssembly.instantiate = new Proxy(WebAssembly.instantiate, {
  async apply(instantiate, _, args: Parameters<typeof WebAssembly.instantiate>) {
    const made = await instantiate(...args);

    observe(made);

    return made;
  },
});

const write = Promise.withResolvers<void>();
const leave = Promise.withResolvers<void>();
const last = Promise.withResolvers<void>();
let ready = 0;
let saved = 0;

const agents = Array.from({ length: 20 }, (_, index) =>
  defineAgent(Weeks, {
    name: `writer${index}`,
    task: "Write one card and stay until the check ends",
    run: async (canvas) => {
      ready += 1;
      await write.promise;
      const { status } = await canvas.edit(Task.create({ title: "x".repeat(60_000), week: 1 }));

      if (status === "saved") {
        saved += 1;
      }

      await (index === 0 ? last : leave).promise;
    },
  }),
);

const app = cloudflareServer<Bindings>({
  canvases: [Weeks],
  agents,
  person: (request) => ({ id: new URL(request.url).pathname.split("/").at(-1) ?? "you" }),
});

export class Canvas extends app.Canvas {
  readonly #sql: ObjectState["storage"]["sql"];

  constructor(state: ObjectState, env: Bindings) {
    super(state, env);
    this.#sql = state.storage.sql;
  }

  override readonly fetch = async (request: Request): Promise<Response> => {
    switch (new URL(request.url).pathname) {
      case "/write":
        write.resolve();

        return new Response();
      case "/leave":
        leave.resolve();

        return new Response();
      case "/last":
        last.resolve();

        return new Response();
      case "/inventory": {
        const rows = this.#sql.exec("SELECT state FROM snapshot");

        const intents = this.#sql.exec(
          "SELECT name FROM sqlite_master WHERE name = 'agent_intent'",
        );

        return Response.json({
          ...inventory(),
          ownIntents: Object.hasOwn(this, "intents"),
          tables: [...intents].length,
          ready,
          saved,
          states: [...rows].map((row) => row["state"]),
        });
      }

      default:
        return super.fetch(request);
    }
  };
}

export class Checker extends Shipped {
  #openedAt = -1;

  override async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === "/checker") {
      return Response.json({ ...inventory(), checker: this.#openedAt });
    }

    this.#openedAt = memories.length;

    return super.fetch(request);
  }
}

export default {
  fetch(request: Request, env: Bindings) {
    const { pathname } = new URL(request.url);

    if (pathname.startsWith("/sanguine/")) {
      return app.fetch(request, env);
    }

    const objects = pathname === "/checker" ? env.CHECKER : env.CANVAS;

    return objects.getByName(Weeks.name).fetch(request);
  },
};
