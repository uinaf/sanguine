import { readPass, signPass } from "@sanguine.build/access";
import { writerOf } from "@sanguine.build/client/inside";
import { cloudflareServer } from "@sanguine.build/cloudflare";
import {
  is,
  maxValue,
  minValue,
  number,
  object,
  parseJson,
  pipe,
  safeParse,
  string,
  uuid,
} from "valibot";

import { askForPicture } from "./artist-model.ts";
import { openArtists } from "./artists.ts";
import { type Config, type Env, readConfig } from "./config.ts";
import { openDrawing, type OpenedDrawing } from "./drawing-client.ts";
import { Drawing, Stroke } from "./drawing.ts";
import { openDoor } from "./door.ts";
import {
  passSeconds,
  ownerAnswerMs,
  presence as presenceLimits,
  removalAnswerMs,
  watchers,
} from "./limits.ts";
import { marksPage, type ShownMark } from "./marks-page.ts";
import { openMarks } from "./marks.ts";
import { owner, ownerHtml } from "./owner-page.ts";
import { ownerPage } from "./owner.ts";
import { type ObjectState, openSocket, type ServerSocket, takeSocket } from "./platform.ts";
import { openPresence } from "./presence.ts";
import { answerMcp } from "./mcp.ts";
import { openOwnAgents } from "./own-agents.ts";
import { openProfiles, type Profile } from "./profiles.ts";

export type Action =
  | "visit"
  | "pass"
  | "canvas"
  | "presence"
  | "add-agent"
  | "invite-agent"
  | "setup-agent"
  | "mcp"
  | "stop-agent"
  | "pause-agent"
  | "resume-agent";

const canvas = Drawing.name;
const streamId = pipe(string(), uuid());
const coordinate = pipe(number(), minValue(-1e6), maxValue(1e6));
const side = pipe(number(), minValue(1), maxValue(1e6));

const View = pipe(
  string(),
  parseJson(),
  object({ x: coordinate, y: coordinate, width: side, height: side }),
);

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

/** What the Worker asks. It has already checked the address and the origin. */
export function askEntrance(env: Env, action: Action, request: Request): Promise<Response> {
  const asked = new URL(`https://entrance.invalid/${action}`);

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

  if (action === "mcp" || action === "invite-agent") {
    headers.set("Sanguine-Client", request.headers.get("Sanguine-Client") ?? "");
  }

  if (action === "pass" && request.headers.get("Sanguine-Visit") === "1") {
    headers.set("Sanguine-Visit", "1");
  }

  if (action === "canvas" || action === "presence") {
    headers.set("upgrade", "websocket");
  }

  const body = action === "mcp" || action.endsWith("-agent") ? request.body : null;

  return env.ENTRANCE.getByName(canvas).fetch(
    new Request(asked, { headers, ...(body && { method: "POST", body }) }),
  );
}

export type OwnerAction = "people" | "remove" | "restore" | "marks" | "hide" | "show";

/** What the owner wants. The Worker has already checked that it is the owner. */
export async function askAsOwner(env: Env, action: OwnerAction, target = ""): Promise<Response> {
  const asked = new URL(`https://entrance.invalid/owner/${action}`);

  asked.search = String(new URLSearchParams({ target }));

  return env.ENTRANCE.getByName(canvas).fetch(new Request(asked));
}

const say = (status: number, text: string | null = null, headers?: HeadersInit): Response =>
  new Response(text, { status, ...(headers && { headers }) });

const notNow = () =>
  ownerHtml(
    "Try again",
    '<p>The drawing did not answer. What you asked for last may not have reached everybody yet.</p><p><a href="/owner/marks">Try again</a></p>',
    503,
  );

async function within<Answer>(ms: number, asked: Promise<Answer>): Promise<Answer | "late"> {
  const late = Promise.withResolvers<"late">();

  const timer = setTimeout(() => {
    late.resolve("late");
  }, ms);

  try {
    return await Promise.race([asked, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function openTurns() {
  let last: Promise<unknown> = Promise.resolve();

  return <Done>(work: () => Promise<Done>): Promise<Done> => {
    const done = last.then(work);

    last = done.catch(() => {});

    return done;
  };
}

const refusals = { full: 409, tooMany: 429, failed: 502 };

type Work = (drawing: OpenedDrawing, over: AbortSignal) => Promise<Response>;

const shownIn = (drawing: OpenedDrawing): ReadonlyArray<ShownMark> =>
  drawing
    .list(Stroke)
    .filter(({ ink }) => ink !== "")
    .map(({ id, ink }) => ({ id, ink, writer: writerOf(drawing, id, "ink") ?? "" }));

const nodeIn = (drawing: OpenedDrawing, id: string) =>
  drawing.list(Stroke).find((each) => each.id === id);

async function hasWritten(drawing: OpenedDrawing, node: ReturnType<typeof nodeIn>, ink: string) {
  return (
    node === undefined || (await drawing.edit(Stroke.update(node, { ink }))).status === "saved"
  );
}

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
  readonly #marks: ReturnType<typeof openMarks>;
  readonly #join = openPresence();
  readonly #door = openDoor();
  readonly #artists: ReturnType<typeof openArtists>;
  readonly #ownAgents: ReturnType<typeof openOwnAgents>;
  readonly #changes = openTurns();
  readonly #listings = openTurns();

  constructor({ storage }: ObjectState, env: Env) {
    this.#env = inNewRoom(env);

    const bound = { sql: storage.sql, sync: () => storage.sync() };

    this.#profiles = openProfiles(bound);
    this.#marks = openMarks(bound);
    this.#artists = openArtists({
      ...{ report, join: this.#join, hasPeople: () => this.#door.hasPeople() },
      openDrawing: (writer) => this.#openDrawing(writer),
      ask: (letter, stopped) =>
        askForPicture(settingsOf(this.#env).ARTIST_KEY ?? "", letter, stopped),
    });
    this.#ownAgents = openOwnAgents({
      add: this.#artists.add,
      mayEnter: (writer) => this.#profiles.mayEnter(writer) && this.#door.mayDraw(writer),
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
      can: this.#door.mayDraw(writer) ? ["view", "edit"] : ["view"],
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
    const everyMs = this.#door.isWatching(writer) ? watchers.everyMs : presenceLimits.everyMs;
    const forget = this.#door.show(writer, own);

    if (forget === undefined) {
      return say(503);
    }

    this.#prepareAgent();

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
      everyMs,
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

  async #signFor(writer: string): Promise<string> {
    return signPass({
      ...{ secrets: [settingsOf(this.#env).PASS_SECRET], canvas, now: Date.now() },
      ...(await app.reached(this.#env, canvas)),
      person: { id: writer, name: writer },
      can: ["view", "edit"],
    });
  }

  #prepareAgent(): void {
    if (settingsOf(this.#env).ARTIST_KEY !== undefined) {
      this.#artists.prepare();
    }
  }

  #openDrawing(writer: string): Promise<OpenedDrawing> {
    return openDrawing({
      ...{ report, openRoom: () => this.#openRoom(), getPass: () => this.#signFor(writer) },
    });
  }

  async #addAgent(asked: string, starter: string): Promise<Response> {
    const view = safeParse(View, asked);

    if (!view.success) {
      return say(400);
    }

    if (settingsOf(this.#env).ARTIST_KEY === undefined) {
      return say(503);
    }

    if (!this.#profiles.mayEnter(starter) || !this.#door.mayDraw(starter)) {
      return say(403);
    }

    const encoder = new TextEncoder();
    let page: ReadableStreamDefaultController<Uint8Array> | undefined;

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        page = controller;
      },
      cancel() {
        page = undefined;
      },
    });

    const tell = (line: string) => page?.enqueue(encoder.encode(`${line}\n`));

    const adding = this.#artists.add(view.output, starter, ({ x, y, width, height }) => {
      tell(`place ${x} ${y} ${width} ${height}`);
    });

    this.#prepareAgent();

    const agent = await adding;

    if (!("writer" in agent)) {
      return say(refusals[agent.why]);
    }

    tell(`name ${agent.writer}`);
    void agent.over.then((why) => {
      tell(`over ${why}`);
      page?.close();
    });

    return new Response(body);
  }

  async #stopAgent(writer: string): Promise<Response> {
    await this.#artists.stop(writer);

    return say(204);
  }

  async #withDrawing(work: Work, until = Date.now() + ownerAnswerMs): Promise<Response> {
    if (until <= Date.now()) {
      return notNow();
    }

    const drawing = await this.#openDrawing(owner);

    const over = new AbortController();

    try {
      const answer = await within(
        until - Date.now(),
        drawing.loaded.then(() => work(drawing, over.signal)),
      );

      return answer === "late" ? notNow() : answer;
    } catch (cause) {
      report(new Error("the owner's page could not finish", { cause }));

      return notNow();
    } finally {
      over.abort();
      await drawing[Symbol.asyncDispose]();
    }
  }

  #hideListed(): Promise<void> {
    return this.#listings(async () => {
      const hidden = this.#marks
        .all()
        .filter(({ state }) => state === "hiding" || state === "hidden");

      await app.hide(this.#env, canvas, new Set(hidden.map(({ id }) => id)));
    });
  }

  #changeMark(work: Work): Promise<Response> {
    const until = Date.now() + ownerAnswerMs;

    return this.#changes(() => this.#withDrawing(work, until));
  }

  async #hide(drawing: OpenedDrawing, id: string, over: AbortSignal): Promise<Response> {
    over.throwIfAborted();

    const shown = shownIn(drawing).find((each) => each.id === id);
    const node = nodeIn(drawing, id);
    const kept = this.#marks.all().find((each) => each.id === id);
    const mark = shown ?? (kept?.state === "shown" ? undefined : kept);

    if (mark === undefined || (shown === undefined && kept?.state === "hidden")) {
      return say(204);
    }

    await this.#marks.hide(mark);
    await this.#hideListed();

    const isWritten = await hasWritten(drawing, node, "");

    over.throwIfAborted();

    if (isWritten) {
      await this.#marks.turn(id, "hidden");
    }

    return say(204);
  }

  async #showAgain(drawing: OpenedDrawing, id: string, over: AbortSignal): Promise<Response> {
    over.throwIfAborted();

    const shown = shownIn(drawing).find((each) => each.id === id);
    const node = nodeIn(drawing, id);
    const mark = this.#marks.all().find((each) => each.id === id);

    if (mark === undefined || mark.state === "shown") {
      return say(204);
    }

    await this.#marks.turn(id, "showing");
    await this.#hideListed();

    const isWritten = shown !== undefined || (await hasWritten(drawing, node, mark.ink));

    over.throwIfAborted();

    if (isWritten) {
      await this.#marks.shown(id);
    }

    return say(204);
  }

  async #storeRemoval(personId: string, requestId: Uint8Array): Promise<boolean> {
    try {
      const end = { personId, endsRuns: true, by: owner, requestId };
      const answer = await within(removalAnswerMs, app.endAccess(this.#env, canvas, end));

      return answer !== "late" && answer.tag === "stored";
    } catch (cause) {
      report(new Error("the drawing did not store a removal", { cause }));

      return false;
    }
  }

  async #remove(writer: string): Promise<Response> {
    const requestId = await this.#profiles.remove(writer);

    if (requestId === undefined) {
      return say(404);
    }

    this.#door.endCursors(writer);
    this.#artists.stopAllOf(writer);

    if (await this.#storeRemoval(writer, requestId)) {
      await this.#profiles.stored(writer);
    } else {
      this.#door.endPlaces(writer);
    }

    return say(204);
  }

  async #answerOwner(action: string, target: string): Promise<Response> {
    switch (action) {
      case "/owner/people":
        return ownerPage(this.#profiles.people(this.#door.writers()), target);
      case "/owner/remove":
        return this.#remove(target);
      case "/owner/restore":
        return say((await this.#profiles.restore(target)) ? 204 : 409);
      case "/owner/marks":
        return this.#withDrawing(async (drawing) =>
          marksPage(shownIn(drawing), this.#marks.all(), target),
        );
      case "/owner/hide":
        return this.#changeMark((drawing, over) => this.#hide(drawing, target, over));
      case "/owner/show":
        return this.#changeMark((drawing, over) => this.#showAgain(drawing, target, over));
      default:
        return say(404);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);

    if (pathname.startsWith("/owner/")) {
      return this.#answerOwner(pathname, searchParams.get("target") ?? "");
    }

    let cookies = request.headers.get("cookie");

    if (pathname === "/visit") {
      return say(this.#profiles.removed(cookies) ? 410 : 204);
    }

    const client = request.headers.get("Sanguine-Client") ?? "";

    if (pathname === "/mcp") {
      return answerMcp(await request.text(), this.#ownAgents, client);
    }

    let fresh: string | undefined;

    if (pathname === "/pass" && request.headers.get("Sanguine-Visit") === "1") {
      const cookie = await this.#profiles.visit(cookies);

      if (cookie === 410) {
        return say(403);
      }

      fresh = cookie;
      cookies = cookie;
    }

    const profile = this.#profiles.find(cookies);

    if (profile === undefined) {
      return say(403);
    }

    const until = profile.expires;

    switch (pathname) {
      case "/pass":
        try {
          const signed = await this.#sign(profile, until);

          const still = this.#profiles.find(cookies);

          if (fresh && signed.ok) {
            signed.headers.set("Set-Cookie", fresh);
          }

          return still ? signed : say(403);
        } catch (cause) {
          report(new Error("cannot sign a pass", { cause }));

          return say(503, null, fresh ? { "Set-Cookie": fresh } : undefined);
        }

      case "/add-agent":
        return this.#addAgent(await request.text(), profile.writer);
      case "/setup-agent":
        return this.#door.mayDraw(profile.writer)
          ? say(200, this.#ownAgents.setup(profile.writer))
          : say(403);
      case "/invite-agent": {
        const view = safeParse(View, await request.text());

        if (!view.success) {
          return say(400);
        }

        if (!this.#door.mayDraw(profile.writer)) {
          return say(403);
        }

        const invitation = this.#ownAgents.invite(profile.writer, view.output, client);

        return invitation === 409 || invitation === 410
          ? say(invitation)
          : say(204, null, { "Sanguine-Remaining-Ms": String(invitation.remainingMs) });
      }

      case "/stop-agent":
        return this.#stopAgent(await request.text());
      case "/pause-agent":
      case "/resume-agent": {
        const isPaused = pathname === "/pause-agent";
        const isTheirs = this.#artists.pause(await request.text(), profile.writer, isPaused);

        return say(isTheirs ? 204 : 404);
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
