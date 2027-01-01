import { readPass, signPass } from "@sanguine.build/access";
import { cloudflareServer } from "@sanguine.build/cloudflare";
import { is, pipe, string, uuid } from "valibot";

import type { Tester } from "./access.ts";
import { type Config, type Env, readConfig } from "./config.ts";
import { Drawing } from "./drawing.ts";
import { openDoor } from "./door.ts";
import { passSeconds, presence as presenceLimits, removalAnswerMs } from "./limits.ts";
import { ownerPage } from "./owner.ts";
import { type ObjectState, openSocket, type ServerSocket, takeSocket } from "./platform.ts";
import { openPresence } from "./presence.ts";
import { openProfiles, type Profile } from "./profiles.ts";

/** `ended`: the Worker saw the sign-in end, so this only tells whether the profile is still good. */
export type Action = "visit" | "pass" | "ended" | "canvas" | "presence";

const canvas = Drawing.name;
const streamId = pipe(string(), uuid());

export const canvasPath = `/sanguine/canvas/${encodeURIComponent(canvas)}`;

function settingsOf(env: Env): Config {
  const config = readConfig(env);

  if (config === undefined) {
    throw new Error("this host is closed");
  }

  return config;
}

const app = cloudflareServer<Env>({
  canvases: [Drawing],
  secrets: (env) => [settingsOf(env).PASS_SECRET],
});

const inNewRoom = (env: Env): Env => ({
  ...env,
  CANVAS: { getByName: (name) => env.CANVAS.getByName(`${name}-6`) },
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

/** What the owner wants. The Worker has already checked that it is the owner. */
export async function askAsOwner(
  env: Env,
  { id }: Tester,
  action: "people" | "remove" | "restore",
  writer = "",
): Promise<Response> {
  const asked = new URL(`https://entrance.invalid/owner/${action}`);

  asked.search = String(new URLSearchParams({ id, writer }));

  return env.ENTRANCE.getByName(canvas).fetch(new Request(asked));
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
 * Who comes to the canvas: the profiles, their passes and what they show while they draw. The room
 * checks each pass again by itself.
 *
 * It finds the room under a name with "-6", the format of the saved entries. The object under the plain
 * name has the old drawing in format 5, which no version since undo can open. It stays for the way back
 * to the version before, and can be deleted later. The name with "-6" has to stay, because the new
 * drawing is stored under it.
 */
export class Entrance {
  readonly #env: Env;
  readonly #profiles: ReturnType<typeof openProfiles>;
  readonly #join = openPresence();
  readonly #door = openDoor();

  constructor({ storage }: ObjectState, env: Env) {
    this.#env = inNewRoom(env);
    this.#profiles = openProfiles({
      sql: storage.sql,
      sync: () => storage.sync(),
    });
  }

  async #openRoom(): Promise<ServerSocket> {
    const headers = { origin: settingsOf(this.#env).ORIGIN, upgrade: "websocket" };

    return takeSocket(
      await app.fetch(new Request(headers.origin + canvasPath, { headers }), this.#env),
    );
  }

  async #sign({ writer }: Profile, until: number): Promise<Response> {
    const { history, position } = await app.reached(this.#env, canvas);
    const now = Date.now();

    const lastsSeconds = Math.min(
      passSeconds.most,
      Math.floor(until / 1000) - Math.floor(now / 1000),
    );

    if (lastsSeconds < 1) {
      return say(403);
    }

    const pass = await signPass({
      ...{ secrets: [settingsOf(this.#env).PASS_SECRET], canvas },
      ...{ history, position, now, lastsSeconds },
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
        const secrets = [settingsOf(this.#env).PASS_SECRET] as const;
        const { history } = await app.reached(this.#env, canvas);
        const read = await readPass(signed, { secrets, canvas, history });

        const isTheirs = read.tag === "pass" && read.pass.person.id === writer;

        return isTheirs && this.#profiles.mayEnter(writer) ? read.pass : undefined;
      },
      openRoom: () => this.#openRoom(),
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

  async #storeRemoval(personId: string, requestId: Uint8Array): Promise<boolean> {
    const late = Promise.withResolvers<"late">();

    const timer = setTimeout(() => {
      late.resolve("late");
    }, removalAnswerMs);

    try {
      const end = { personId, endsRuns: true, by: "owner", requestId };
      const answer = await Promise.race([app.endAccess(this.#env, canvas, end), late.promise]);

      return answer !== "late" && answer.tag === "stored";
    } catch (cause) {
      report(new Error("the drawing did not store a removal", { cause }));

      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async #remove(writer: string, owner: string): Promise<Response> {
    const endings = await this.#profiles.remove(writer, owner);

    if (endings === undefined) {
      return say(404);
    }

    for (const ending of endings) {
      this.#door.endCursors(ending.writer);
    }

    await Promise.all(
      endings.map(async ({ writer: personId, requestId }) => {
        if (await this.#storeRemoval(personId, requestId)) {
          await this.#profiles.stored(personId);
        } else {
          this.#door.endPlaces(personId);
        }
      }),
    );

    return say(204);
  }

  async #answerOwner(action: string, asked: URLSearchParams): Promise<Response> {
    const [owner, writer] = [asked.get("id") ?? "", asked.get("writer") ?? ""];

    switch (action) {
      case "/owner/people":
        return ownerPage(this.#profiles.people(owner), writer);
      case "/owner/remove":
        return this.#remove(writer, owner);
      case "/owner/restore":
        return say((await this.#profiles.restore(writer)) ? 204 : 409);
      default:
        return say(404);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);

    if (pathname.startsWith("/owner/")) {
      return this.#answerOwner(pathname, searchParams);
    }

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
