import { randomBytes } from "node:crypto";

import { readPass, type Secrets, signPass } from "@sanguine.build/access";
import { cloudflareServer } from "@sanguine.build/cloudflare";
import { decodeServerMessage, encodeClientMessage, type Welcome } from "@sanguine.build/proto/v1";
import { pageBytes, protocol } from "@sanguine.build/proto/protocol";
import { instance, is, pipe, string, uuid } from "valibot";

import type { Tester } from "./access.ts";
import { type Env, readConfig } from "./config.ts";
import { Drawing } from "./drawing.ts";
import { openDoor } from "./door.ts";
import { passSeconds, presence as presenceLimits, sockets } from "./limits.ts";
import { type ObjectState, openSocket, type ServerSocket, takeSocket } from "./platform.ts";
import { openPresence } from "./presence.ts";
import { openProfiles, type Profile } from "./profiles.ts";

/** `ended`: the Worker saw the sign-in end, so this only tells whether the profile is still good. */
export type Action = "visit" | "pass" | "ended" | "canvas" | "presence";

const writerHeader = "X-Sanguine-Writer";
const canvas = Drawing.name;
const streamId = pipe(string(), uuid());

export const canvasPath = `/sanguine/canvas/${encodeURIComponent(canvas)}`;

const app = cloudflareServer<Env>({
  canvases: [Drawing],
  person: (request) => {
    const id = request.headers.get(writerHeader);

    return id === null ? null : { id };
  },
});

export const { Canvas } = app;

/** What the Worker asks. It has already checked the tester, the address and the origin. */
export function askEntrance(
  env: Env,
  action: Action,
  { id, until }: Tester,
  request: Request,
): Promise<Response> {
  const asked = new URL(`https://entrance.invalid/${action}`);

  asked.search = String(new URLSearchParams({ id, until: String(until) }));

  if (action === "presence") {
    const streams = new URL(request.url).searchParams.getAll("stream");
    const [stream] = streams;

    if (stream !== undefined) {
      if (streams.length !== 1 || !is(streamId, stream)) {
        return Promise.resolve(say(400));
      }

      asked.searchParams.set("stream", stream);
    }
  }

  const headers = new Headers({ cookie: request.headers.get("cookie") ?? "" });

  if (action === "canvas" || action === "presence") {
    headers.set("upgrade", "websocket");
  }

  return env.ENTRANCE.getByName(canvas).fetch(new Request(asked, { headers }));
}

const say = (status: number, text: string | null = null, headers?: HeadersInit): Response =>
  new Response(text, { status, ...(headers && { headers }) });

const refusalOf = (profile: Profile | undefined, { until }: Tester): 401 | 403 | undefined => {
  if (profile === undefined) {
    return 403;
  }

  return until > Date.now() ? undefined : 401;
};

function report(error: Error): void {
  // oxlint-disable-next-line no-console -- The logs of the Worker are where its operator looks.
  console.error("The entrance:", error);
}

/**
 * Who comes to the canvas: the profiles, their passes and what they show while they draw. It has the
 * secret of the passes only in its memory. After a restart, each page gets a new pass by itself.
 */
export class Entrance {
  readonly #env: Env;
  readonly #profiles: ReturnType<typeof openProfiles>;
  readonly #secrets: Secrets = [randomBytes(32).toString("base64")];
  readonly #join = openPresence();
  readonly #door = openDoor();
  #room: Promise<Pick<Welcome, "historyId" | "position">> | undefined;

  constructor({ storage }: ObjectState, env: Env) {
    this.#env = env;
    this.#profiles = openProfiles({
      sql: storage.sql,
      sync: () => storage.sync(),
    });
  }

  async #openRoom(writer: string): Promise<ServerSocket> {
    const origin = readConfig(this.#env)?.ORIGIN;

    if (origin === undefined) {
      throw new Error("this host is closed");
    }

    const headers = { origin, upgrade: "websocket", [writerHeader]: writer };

    return takeSocket(await app.fetch(new Request(origin + canvasPath, { headers }), this.#env));
  }

  async #ask(): Promise<Pick<Welcome, "historyId" | "position">> {
    const hello = encodeClientMessage({
      oldestOpenEdit: 1,
      kind: {
        case: "hello",
        value: {
          ...{ protocol, clientId: "", historyId: "", position: 0, pass: "" },
          page: new Uint8Array(randomBytes(pageBytes)),
        },
      },
    });

    if (!hello.ok) {
      throw new Error("cannot encode a hello");
    }

    const room = await this.#openRoom("Entrance");
    const heard = Promise.withResolvers<Welcome>();

    const timer = setTimeout(() => {
      heard.reject(new Error("the room said no welcome in time"));
    }, sockets.answerMs);

    room.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      const read = is(instance(ArrayBuffer), data)
        ? decodeServerMessage(new Uint8Array(data))
        : undefined;

      if (read?.ok === true && read.value.kind.case === "welcome") {
        heard.resolve(read.value.kind.value);
      }
    });
    room.addEventListener("close", () => {
      heard.reject(new Error("the room closed before its welcome"));
    });
    room.send(new Uint8Array(hello.bytes));

    try {
      const { historyId, position } = await heard.promise;

      return { historyId, position };
    } finally {
      clearTimeout(timer);
      room.close();
    }
  }

  #reached() {
    this.#room ??= this.#ask().catch((error: unknown) => {
      this.#room = undefined;
      throw error;
    });

    return this.#room;
  }

  async #sign({ writer }: Profile, until: number): Promise<Response> {
    const { historyId: history, position } = await this.#reached();
    const now = Date.now();

    const lastsSeconds = Math.min(
      passSeconds.most,
      Math.floor(until / 1000) - Math.floor(now / 1000),
    );

    if (lastsSeconds < 1) {
      return say(403);
    }

    const pass = await signPass({
      ...{ secrets: this.#secrets, canvas, history, position, now, lastsSeconds },
      person: { id: writer, name: writer },
      can: ["view", "edit"],
    });

    return say(200, pass, { "Content-Type": "text/plain; charset=utf-8" });
  }

  #seat({ writer }: Profile): Response {
    const { answer, socket: page } = openSocket();

    this.#door.knock(writer, {
      ...{ page, report },
      read: async (signed) => {
        const { historyId: history } = await this.#reached();
        const read = await readPass(signed, { secrets: this.#secrets, canvas, history });

        return read.tag === "pass" && read.pass.person.id === writer ? read.pass : undefined;
      },
      openRoom: () => this.#openRoom(writer),
    });

    return answer;
  }

  #show({ writer }: Profile, until: number, id: string | undefined): Response {
    const own: Parameters<ReturnType<typeof openDoor>["show"]>[1] = { id };
    const forget = this.#door.show(writer, own);

    if (forget === undefined) {
      return say(503);
    }

    const { answer, socket } = openSocket();
    let isOver = false;
    const expires = Math.min(until, Date.now() + passSeconds.most * 1000);

    const stream = this.#join(
      writer,
      (text) => {
        if (
          Date.now() >= expires ||
          socket.readyState !== WebSocket.OPEN ||
          socket.bufferedAmount >= presenceLimits.bytes
        ) {
          return false;
        }

        socket.send(text);

        return true;
      },
      expires,
    );

    const leave = () => {
      if (!isOver) {
        isOver = true;
        forget();
        clearTimeout(timer);
        stream.leave();
        socket.close();
      }
    };

    const timer = setTimeout(leave, expires - Date.now());

    own.close = leave;

    socket.addEventListener("close", leave);
    socket.addEventListener("error", leave);
    socket.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      own.isDoubted = false;

      if (!is(string(), data) || !stream.receive(data)) {
        leave();
      }
    });

    return answer;
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const tester = { id: searchParams.get("id") ?? "", until: Number(searchParams.get("until")) };
    const cookies = request.headers.get("cookie");

    if (pathname === "/visit") {
      if (!(tester.until > Date.now())) {
        return say(403);
      }

      const cookie = await this.#profiles.visit(cookies, tester);

      return is(string(), cookie) ? say(204, null, { "Set-Cookie": cookie }) : say(cookie);
    }

    const profile = this.#profiles.find(cookies, tester);

    if (pathname === "/ended") {
      return say(profile === undefined ? 403 : 401);
    }

    const refusal = refusalOf(profile, tester);

    if (profile === undefined || refusal !== undefined) {
      return say(pathname === "/pass" ? (refusal ?? 403) : 403);
    }

    const until = Math.min(tester.until, profile.expires);

    switch (pathname) {
      case "/pass":
        try {
          const signed = await this.#sign(profile, until);
          const late = refusalOf(this.#profiles.find(cookies, tester), tester);

          return late === undefined ? signed : say(late);
        } catch (cause) {
          report(new Error("cannot sign a pass", { cause }));

          return say(503);
        }

      case "/canvas":
        return this.#seat(profile);
      case "/presence":
        return this.#show(profile, until, searchParams.get("stream") ?? undefined);
      default:
        return say(404);
    }
  }
}
