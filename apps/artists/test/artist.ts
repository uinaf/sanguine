import { number, object, parse, string } from "valibot";

import { openWorkerdArtist, type ArtistStorage } from "../src/workerd.ts";
import { endpoint, Fixture, lastTool } from "./provider.ts";

type State = {
  storage: ArtistStorage & {
    get(key: string): Promise<string | undefined>;
    put(key: string, value: string): Promise<void>;
    sync(): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  abort(reason: string): never;
};

type Room = {
  ROOM: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
};

export class Artist {
  readonly host: ReturnType<typeof openWorkerdArtist>;
  readonly fixture = new Fixture();
  readonly denied = Promise.withResolvers<{ request: Request; status: number }>();
  readonly held = Promise.withResolvers<void>();
  readonly calls: Array<string> = [];
  readonly state: State;
  readonly room: Room;
  readonly cancel = new AbortController();
  stalling = false;
  blocked = 0;
  finished = false;

  constructor(state: State, room: Room) {
    this.state = state;
    this.room = room;
    this.host = state.blockConcurrencyWhile(() =>
      openWorkerdArtist({
        storage: state.storage,
        system: "Draw a feather.",
        provider: {
          baseURL: "https://fixture.invalid/v1",
          model: "pip",
          apiKey: "fixture",
          send: (request) =>
            this.stalling ? this.fixture.stall(request) : this.fixture.respond(request),
        },
        called: (name) => {
          this.calls.push(name);
        },
        blocked: (request, status) => {
          this.blocked++;

          if (request.method === "POST" && request.url === endpoint) {
            this.denied.resolve({ request, status });
          }
        },
        room: async (call) => {
          const input = call.name === "draw" ? call.ink : call.name === "inspect" ? call.point : {};

          const operation =
            call.name === "model" ? undefined : [call.sessionID, call.messageID, call.callID];

          if (call.name === "inspect" && call.grant === "withdraw") {
            this.cancel.abort();
          }

          const send = (body: string) =>
            this.ask(call.name, body, call.grant, call.signal, operation);

          const result = await send(JSON.stringify(input));

          if (call.name === "draw" && call.grant === "repeat") {
            const same = await send(JSON.stringify(input));
            const changed = await send(JSON.stringify({ ...input, color: "white" }));

            if (same !== "committed" || changed !== "denied") {
              throw Error("The room did not reconcile the repeated operation");
            }
          }

          if (call.name === "draw" && result === "committed" && call.grant === "interrupt") {
            state.abort("lost tool reply");
          }

          if (call.name === "draw" && result === "committed" && call.grant === "hold") {
            this.held.resolve();
            await new Promise(() => {});
          }

          return result;
        },
      }),
    );
  }

  async ask(
    name: string,
    input: string,
    grant?: string,
    signal?: AbortSignal,
    operation?: Array<string>,
  ) {
    const result = await this.room.ROOM.getByName("canvas").fetch(
      new Request(`https://room.invalid/${name}`, {
        method: "POST",
        body: JSON.stringify({ grant, input, operation }),
        ...(signal && { signal }),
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

    if (trial === "held") {
      await this.held.promise;

      return new Response("held");
    }

    if (trial === "reached") {
      await this.fixture.reached.promise;

      return Response.json(this.fixture.stalled.map(({ url, method }) => ({ url, method })));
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
        const denied = await Promise.race([this.denied.promise, this.fixture.reached.promise]);

        if (denied) {
          replay = { status: denied.status, tool: await lastTool(denied.request) };
        }
      }

      await host.wait(id);
    } else if (trial !== "ready") {
      const answer = await this.ask("claim", trial);

      if (answer === "disabled") {
        return new Response(null, { status: 403 });
      }

      const grant = parse(object({ grant: string(), expiresAt: number() }), JSON.parse(answer));
      this.stalling = trial === "stall";
      this.fixture.follow(trial);
      this.finished = await host.run(
        { ...grant, signal: AbortSignal.any([request.signal, this.cancel.signal]) },
        "Draw.",
        async (id) => {
          await this.state.storage.put("session", id);

          if (trial === "cancel") {
            this.cancel.abort();
          }

          if (trial === "startup") {
            await this.state.storage.sync();
            this.state.abort("interrupted before prompt");
          }
        },
      );
    }

    return Response.json({
      replay,
      calls: this.calls,
      asked: this.fixture.asked,
      offers: this.fixture.offers,
      parameters: this.fixture.parameters,
      results: this.fixture.results,
      stalled: this.fixture.stalled.map((sent) => sent.signal.aborted),
      blocked: this.blocked,
      finished: this.finished,
    });
  }
}
