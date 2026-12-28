import { Plugin } from "@opencode/plugin";
import { OpenCodeWorkerd } from "@opencode/sdk/workerd";

import { endpoint, Fixture, lastTool } from "./provider.ts";

type Storage = Parameters<typeof OpenCodeWorkerd.create>[0]["storage"];

type State = {
  storage: Storage & {
    get(key: string): Promise<string | undefined>;
    put(key: string, value: string): Promise<void>;
    sync(): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  abort(reason: string): never;
};

type Room = { ROOM: { getByName(name: string): { fetch(request: Request): Promise<Response> } } };

const inputs = {
  observe: {},
  inspect: { x: { type: "integer" }, y: { type: "integer" } },
  draw: { points: { type: "array", items: { type: "integer" } } },
  finish: {},
};

export class Artist {
  readonly host: Promise<OpenCodeWorkerd.Interface>;
  readonly fixture = new Fixture();
  readonly denied = Promise.withResolvers<{ request: Request; status: number }>();
  readonly calls: Array<string> = [];
  readonly state: State;
  readonly room: Room;
  session: string | undefined;
  grant: string | undefined;
  blocked = 0;
  finished = false;

  constructor(state: State, room: Room) {
    this.state = state;
    this.room = room;
    const artist = this;

    const plugin = Plugin.define({
      id: "canvas",
      async setup(ctx) {
        await ctx.tool.transform((tools) => {
          for (const tool of tools.list()) {
            tools.remove(tool.id);
          }

          for (const [name, properties] of Object.entries(inputs)) {
            tools.add({
              name,
              description: name,
              input: {
                type: "object",
                properties,
                required: Object.keys(properties),
                additionalProperties: false,
              },
              options: { codemode: false },
              async execute(input, context) {
                if (!artist.grant || artist.session !== context.sessionID) {
                  return { content: "disabled" };
                }

                artist.calls.push(name);
                const result = await artist.ask(name, JSON.stringify(input));

                if (name === "finish" && result === "finished") {
                  artist.finished = true;
                  artist.grant = undefined;
                }

                if (name === "draw" && result === "committed" && artist.grant === "interrupt") {
                  state.abort("lost tool reply");
                }

                return { content: result };
              },
            });
          }
        });
      },
    });

    this.host = state.blockConcurrencyWhile(() =>
      OpenCodeWorkerd.create({
        storage: state.storage,
        plugins: [plugin],
        config: {
          default_agent: "pip",
          model: "fixture/pip",
          agents: {
            pip: {
              steps: 10,
              system: "Draw a feather.",
              permissions: [
                { action: "*", resource: "*", effect: "deny" },
                ...Object.keys(inputs).map((action) => ({
                  action,
                  resource: "*",
                  effect: "allow" as const,
                })),
              ],
            },
          },
          providers: {
            fixture: {
              package: "@opencode/ai/providers/openai-compatible",
              settings: { baseURL: "https://fixture.invalid/v1", apiKey: "fixture" },
              models: { pip: { capabilities: { tools: true } } },
            },
          },
        },
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          const completion = request.method === "POST" && request.url === endpoint;

          if (!this.grant || !this.session || !completion) {
            this.blocked++;
            const response = new Response(null, { status: 403 });

            if (completion && !this.grant && !this.session) {
              this.denied.resolve({ request, status: response.status });
            }

            return response;
          }

          if ((await this.ask("model", "")) !== "allowed") {
            return new Response(null, { status: 403 });
          }

          return this.fixture.respond(request);
        },
      }),
    );
  }

  async ask(name: string, input: string) {
    const result = await this.room.ROOM.getByName("canvas").fetch(
      new Request(`https://room.invalid/${name}`, {
        method: "POST",
        body: JSON.stringify({ grant: this.grant, input }),
      }),
    );

    return result.text();
  }

  async fetch(request: Request) {
    const host = await this.host;
    const trial = new URL(request.url).pathname.slice(1);

    if (trial === "probe-artist") {
      return globalThis.fetch("http://127.0.0.1/artist");
    }

    if (trial === "pressure") {
      const blocks: Array<Uint8Array> = [];

      while (blocks.length < 512) {
        blocks.push(new Uint8Array(1024 * 1024).fill(1));
      }

      return new Response("limit missing");
    }

    let replay;

    if (trial === "recover" || trial === "replay") {
      const id = await this.state.storage.get("session");

      if (!id) {
        throw Error("Missing persisted session");
      }

      if (trial === "replay") {
        const denied = await this.denied.promise;
        replay = { status: denied.status, tool: await lastTool(denied.request) };
      }

      await host.sessions.wait({ sessionID: id });
    } else if (trial !== "ready") {
      if ((await this.ask("claim", trial)) !== "authorized") {
        return new Response(null, { status: 403 });
      }

      const session = await host.sessions.create({
        location: { directory: "/" },
        title: "fixture",
      });

      await this.state.storage.put("session", session.id);

      if (trial === "startup") {
        await this.state.storage.sync();
        this.state.abort("interrupted before prompt");
      }

      this.session = session.id;
      this.grant = trial;

      try {
        await host.sessions.prompt({ sessionID: session.id, text: "Draw." });
        await host.sessions.wait({ sessionID: session.id });
      } finally {
        this.grant = undefined;
        this.session = undefined;
      }
    }

    return Response.json({
      replay,
      calls: this.calls,
      offers: this.fixture.offers,
      results: this.fixture.results,
      blocked: this.blocked,
      finished: this.finished,
    });
  }
}
