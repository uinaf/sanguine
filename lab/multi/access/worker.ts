import { randomUUID } from "node:crypto";
import { profileCookie } from "./cookie.ts";
import { publicEntry } from "./public-entry.ts";
import module from "@sanguine.build/core/core.wasm";
import { seek } from "../seek.ts";
import { markOf, undoWriter } from "../mark.ts";
import { inverse } from "../gesture.ts";
import { applyUndo } from "../undo.ts";
import { openCore } from "@sanguine.build/core";
import { openInnerTab } from "../../../packages/server/src/tab.ts";
import { fileReport, recordedReport, reportTable } from "./reports.ts";
import { instance, is, number, parse, safeParse, string } from "valibot";
import { signPass, signAgentPass } from "../../../packages/access/src/access.ts";
import { seconds } from "../../../packages/access/src/limits.ts";
import { readAsked } from "../../../packages/cloudflare/src/asked.ts";
import { openObjectRooms, seat } from "../../../packages/cloudflare/src/canvas.ts";
import { openPasses } from "../../../packages/server/src/passes.ts";
import { type Bindings, cloudflareServer } from "../../../packages/cloudflare/src/server.ts";
import {
  openSocket,
  type ObjectState,
  type ServerSocket,
} from "../../../packages/cloudflare/src/platform.ts";
import { presenceRelay } from "../relay.ts";
import { Drawing } from "../../page/stroke.ts";
import {
  maxPeers,
  maxBytes,
  profileCheckMs,
  maxReports,
  maxReportsPerVisitor,
  maxSeeks,
  profileSeconds,
  shortProfileSeconds,
  StrokeKey,
  Writer,
} from "../limits.ts";
import type { EndAccess, Reached } from "@sanguine.build/room";

export { Checker } from "../../../packages/cloudflare/src/checker.ts";

type Env = Bindings & { HTML: string; SHORT_PROFILE?: string };

const deny = () => new Response(null, { status: 403 });

const identify = (env: Env, request: Request, create: boolean) => {
  const { port } = new URL(request.url);

  const action = create
    ? request.headers.get("Sec-Fetch-Dest") === "document" ||
      request.headers.get("X-Canvas-Visit") === "document"
      ? "visit"
      : "open"
    : "check";

  return env.CANVAS.getByName(Drawing.name).fetch(
    new Request(`https://profiles.invalid/${action}/${port}`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
    }),
  );
};

const app = cloudflareServer<Env>({
  canvases: [Drawing],
  async person(request, env) {
    const result = await identify(env, request, false);

    if (!result.ok) {
      return null;
    }

    const writer = parse(Writer, await result.text());

    return { id: `${writer}:${result.headers.get("X-Profile-Version")}` };
  },
});

export class Canvas {
  readonly rooms;
  readonly history;
  private readonly clock;
  private readonly tell;
  private readonly undoing = new Set<string>();
  private readonly rotating = new Set<string>();
  private seeking = 0;
  protected generation = 0;
  protected paused = false;
  readonly passes = openPasses(Date.now).passes;
  readonly abort;
  readonly lifetime;
  readonly storage;
  readonly connections = new Map<() => void, string>();
  private readonly relay = presenceRelay<ServerSocket>(() => this.paused);
  private readonly cursors = new Map<() => void, string>();

  protected async saveRotation() {
    await this.storage.sync();
  }

  protected closeCursors(id?: string) {
    for (const [close, writer] of this.cursors) {
      if (id === undefined || writer === id) {
        close();
      }
    }
  }

  private presence(writer: string, deadline: () => number) {
    if (this.cursors.size >= maxPeers) {
      return deny();
    }

    const { socket, answer } = openSocket();
    socket.accept();
    let expires = deadline();
    let timer: ReturnType<typeof setTimeout>;

    const stream = this.relay.join(socket, writer, (text) => {
      if (
        Date.now() < expires &&
        socket.readyState === 1 &&
        (socket.bufferedAmount ?? 0) < maxBytes
      ) {
        socket.send(text);
      }
    });

    const close = () => {
      if (this.cursors.delete(close)) {
        clearTimeout(timer);
        stream.leave();
        socket.close();
      }
    };

    const check = () => {
      expires = deadline();
      const left = expires - Date.now();

      if (left <= 0) {
        close();

        return;
      }

      timer = setTimeout(check, Math.min(left, profileCheckMs));
    };

    this.cursors.set(close, writer);
    socket.addEventListener("close", close);
    socket.addEventListener("error", close);
    socket.addEventListener("message", ({ data }) => {
      if (
        Date.now() >= expires ||
        !is(string(), data) ||
        data.length > maxBytes ||
        new TextEncoder().encode(data).length > maxBytes
      ) {
        close();

        return;
      }

      try {
        stream.receive(data);
      } catch {
        close();
      }
    });
    check();

    return answer;
  }

  constructor(state: ObjectState, env: Env) {
    const host = openObjectRooms(state, env, {
      passes: this.passes,
      connections: maxPeers,
      forReaders: () => {
        const hidden = this.removedInk();

        return hidden.size ? (raw) => publicEntry(raw, hidden) : undefined;
      },
    });

    this.rooms = host.rooms;
    this.clock = host.clock;
    this.tell = host.tell;
    this.history = host.history;
    this.abort = (reason: string) => state.abort(reason);
    this.lifetime = env.SHORT_PROFILE === "yes" ? shortProfileSeconds : profileSeconds;
    this.storage = state.storage;
    this.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS removed_ink (stroke TEXT PRIMARY KEY) STRICT",
    );
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS visitor (
      digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 0
    ) STRICT`);

    if (
      !Array.from(this.storage.sql.exec("PRAGMA table_info(visitor)")).some(
        (row) => row["name"] === "version",
      )
    ) {
      this.storage.sql.exec("ALTER TABLE visitor ADD COLUMN version INTEGER NOT NULL DEFAULT 0");
    }

    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS removal (
      writer TEXT PRIMARY KEY REFERENCES visitor(writer), request BLOB UNIQUE NOT NULL
    ) STRICT`);
    this.storage.sql.exec(reportTable);
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS moderation (
      decision TEXT PRIMARY KEY, action TEXT NOT NULL, actor TEXT NOT NULL,
      target TEXT NOT NULL, at INTEGER NOT NULL
    ) STRICT`);

    const [last] = this.storage.sql.exec(
      "SELECT action FROM moderation WHERE action IN ('pause','resume') ORDER BY rowid DESC LIMIT 1",
    );

    this.paused = last?.["action"] === "pause";
    this.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS pending_reports ON report(resolved, reporter)",
    );
  }

  private removedInk() {
    return new Set(
      Array.from(this.storage.sql.exec("SELECT stroke FROM removed_ink"), (row) =>
        decodeURIComponent(parse(StrokeKey, row["stroke"])),
      ),
    );
  }

  protected finishRemoval(removal: EndAccess) {
    return this.rooms.endAccess(Drawing.name, removal);
  }

  private full() {
    return this.connections.size + this.undoing.size >= maxPeers;
  }

  private async undo(request: Request, position: number, writer: string, deadline: () => number) {
    const canvas = Drawing.name;
    const history = request.headers.get("X-Canvas-History");
    const issued = this.generation;
    const remaining = () => deadline() - Date.now();

    const denied = () =>
      request.signal.aborted ||
      this.paused ||
      issued !== this.generation ||
      remaining() <= 0 ||
      ![...this.connections.values()].includes(writer);

    if (!history || denied()) {
      return deny();
    }

    if (this.undoing.has(writer) || this.undoing.size >= maxSeeks || this.full()) {
      return new Response(null, { status: 429 });
    }

    this.undoing.add(writer);

    try {
      const gesture = await inverse(this.history, writer, history, position);

      if (denied()) {
        return deny();
      }

      if (!gesture) {
        return new Response(null, { status: 409 });
      }

      const hidden = () => this.removedInk().has(gesture.id);

      if (hidden()) {
        return new Response(null, { status: 410 });
      }

      const getPass = async (at: Reached) => {
        const now = Date.now();

        const lastsSeconds = Math.min(
          seconds.usual,
          Math.floor(deadline() / 1000) - Math.floor(now / 1000),
        );

        if (denied() || lastsSeconds < 1 || at.history !== history) {
          return "";
        }

        const { secrets } = this.passes;

        const from = await signPass({
          canvas,
          ...at,
          now,
          lastsSeconds,
          person: { id: writer, name: writer },
          can: ["view", "edit"],
          secrets,
        });

        const pass = await signAgentPass({
          secrets,
          from,
          agent: { id: undoWriter, name: undoWriter },
          now,
        });

        return denied() ? "" : pass;
      };

      const tab = openInnerTab({
        clock: this.clock,
        openCore: () => openCore(module),
        join: (peer) => this.rooms.join(canvas, { ...peer, getPass }),
        report: (error) => this.tell(canvas, error),
      });

      const result = await applyUndo(tab, gesture, remaining, denied, hidden);
      const headers = new Headers({ "Cache-Control": "no-store" });

      if (result.position !== undefined) {
        headers.set("X-Canvas-Position", String(result.position));
      }

      return new Response(null, { status: result.status, headers });
    } catch {
      return new Response(null, { status: 503 });
    } finally {
      this.undoing.delete(writer);
    }
  }

  private async readPosition(
    request: Request,
    position: number,
    visitor: () => string | undefined,
  ) {
    const history = request.headers.get("X-Canvas-History");

    const stroke =
      request.method === "POST"
        ? safeParse(StrokeKey, request.headers.get("X-Canvas-Stroke"))
        : undefined;

    const reporter = visitor();

    if (
      !history ||
      (stroke && !stroke.success) ||
      !reporter ||
      !Number.isSafeInteger(position) ||
      position < (stroke ? 1 : 0)
    ) {
      return deny();
    }

    if (this.seeking >= maxSeeks) {
      return new Response(null, { status: 429 });
    }

    this.seeking++;

    try {
      const canvas = Drawing.name;
      const at = await this.rooms.reached(canvas);

      if (at.history !== history || at.position < position) {
        return new Response(null, { status: 409 });
      }

      const result = await seek(
        module,
        this.history,
        { canvas, history },
        position,
        request.signal,
      );

      const current = await this.rooms.reached(canvas);

      if (current.history !== history || visitor() !== reporter) {
        return new Response(null, { status: 409 });
      }

      if (!stroke) {
        const removed = this.removedInk();

        const marks = result.objects
          .filter((item) => !removed.has(item.id))
          .map(markOf)
          .filter((mark) => mark.ink);

        return Response.json(
          { history, position, marks },
          { headers: { "Cache-Control": "no-store" } },
        );
      }

      const id = decodeURIComponent(stroke.output);
      const object = result.objects.find((item) => item.id === id);
      const mark = object && markOf(object);

      if (!mark?.ink || ![...this.connections.values()].includes(reporter)) {
        return new Response(null, { status: 409 });
      }

      const { sql } = this.storage;
      sql.exec(
        fileReport,
        reporter,
        history,
        position,
        stroke.output,
        mark.writer,
        Date.now(),
        maxReports,
        reporter,
        maxReportsPerVisitor,
      );
      const [saved] = sql.exec(recordedReport, reporter, history, position, stroke.output);
      await this.storage.sync();

      return new Response(null, { status: saved ? 204 : 429 });
    } catch {
      return new Response(null, { status: 503 });
    } finally {
      this.seeking--;
    }
  }

  async fetch(request: Request) {
    const url = new URL(request.url);

    if (url.origin !== "https://profiles.invalid") {
      const asked = readAsked(request.url);

      if (
        asked.canvas !== Drawing.name ||
        asked.agent !== undefined ||
        request.headers.get("upgrade") !== "websocket"
      ) {
        return deny();
      }

      const [writer, version] = asked.person.split(":");
      const id = parse(Writer, writer);
      const issued = this.generation;

      const deadline = () => {
        const [row] = this.storage.sql.exec(
          "SELECT expires FROM visitor WHERE writer = ? AND version=? AND writer NOT IN (SELECT writer FROM removal)",
          id,
          version ?? "",
        );

        return row ? parse(number(), row["expires"]) : 0;
      };

      if (deadline() <= Date.now()) {
        return deny();
      }

      const getPass = async (at: Reached) => {
        const now = Date.now();
        const end = deadline();

        const lastsSeconds = Math.min(
          seconds.usual,
          Math.floor(end / 1000) - Math.floor(now / 1000),
        );

        if (lastsSeconds < 1) {
          return "";
        }

        const pass = await signPass({
          canvas: asked.canvas,
          ...at,
          now,
          lastsSeconds,
          person: { id, name: id },
          can: this.paused ? ["view"] : ["view", "edit"],
          secrets: this.passes.secrets,
        });

        return issued === this.generation && deadline() >= end && Date.now() < end ? pass : "";
      };

      return seat(
        {
          join: (canvas, { send, close }) => {
            let closed = false;

            const finish = () => {
              closed = true;
              this.connections.delete(disconnect);
              close();
            };

            const disconnect = () => {
              connection.leave();
              finish();
            };

            const connection = this.rooms.join(canvas, { send, getPass, close: finish });

            const leave = () => {
              this.connections.delete(disconnect);
              connection.leave();
            };

            if (!closed) {
              this.connections.set(disconnect, id);
            }

            return { receive: connection.receive, leave };
          },
        },
        this.abort,
        { ...asked, person: id },
      );
    }

    const [, action, port] = url.pathname.split("/");
    const cookies = profileCookie(Number(port));
    const credential = cookies.read(request.headers.get("cookie"));

    const { sql } = this.storage;

    if (request.method === "POST" && url.pathname === "/remove") {
      const result = safeParse(Writer, request.headers.get("X-Writer"));

      if (!result.success) {
        return deny();
      }

      const personId = result.output;
      sql.exec(
        `INSERT INTO removal (writer,request)
        SELECT writer,? FROM visitor WHERE writer=?
        ON CONFLICT(writer) DO NOTHING`,
        crypto.getRandomValues(new Uint8Array(16)),
        personId,
      );
      const [row] = sql.exec("SELECT request FROM removal WHERE writer=?", personId);

      if (!row) {
        return deny();
      }

      const requestId = new Uint8Array(parse(instance(ArrayBuffer), row["request"]));
      this.closeCursors(personId);

      for (const [disconnect, writer] of this.connections) {
        if (writer === personId) {
          disconnect();
        }
      }

      await this.storage.sync();

      const answer = await this.finishRemoval({
        personId,
        by: "operator",
        endsRuns: true,
        requestId,
      });

      return Response.json(answer, { status: answer.tag === "stored" ? 200 : 503 });
    }

    if (credential.status === "absent" && (action === "open" || action === "visit")) {
      if (this.full()) {
        return new Response("The drawing is full. Try again when a tab closes.", {
          status: 503,
          headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      const { hash, cookie } = cookies.issue();
      const writer = `Visitor-${randomUUID().slice(0, 8)}`;
      sql.exec(
        "INSERT INTO visitor (digest,writer,expires) VALUES (?, ?, ?)",
        hash,
        writer,
        (Math.floor(Date.now() / 1000) + this.lifetime) * 1000,
      );
      await this.storage.sync();

      return new Response(writer, {
        headers: {
          "Set-Cookie": cookie,
        },
      });
    }

    if (credential.status !== "present") {
      return deny();
    }

    if (action === "check" && this.rotating.has(credential.hash.toString("hex"))) {
      return new Response(null, { status: 503 });
    }

    if (action === "rotate" && request.method === "POST") {
      const now = Date.now();

      const [profile] = sql.exec(
        "SELECT writer,expires FROM visitor WHERE digest=? AND expires>=? AND writer NOT IN (SELECT writer FROM removal)",
        credential.hash,
        now + 1000,
      );

      if (!profile) {
        return deny();
      }

      const next = cookies.issue(Math.floor((parse(number(), profile["expires"]) - now) / 1000));
      sql.exec(
        "UPDATE visitor SET digest=?, version=version+1 WHERE digest=?",
        next.hash,
        credential.hash,
      );
      this.closeCursors(parse(Writer, profile["writer"]));

      for (const [disconnect, writer] of this.connections) {
        if (writer === profile["writer"]) {
          disconnect();
        }
      }

      const previous = credential.hash.toString("hex");
      this.rotating.add(previous);

      try {
        await this.saveRotation();
      } finally {
        this.rotating.delete(previous);
      }

      return new Response(null, {
        status: 204,
        headers: { "Set-Cookie": next.cookie, "Cache-Control": "no-store" },
      });
    }

    if (action === "visit") {
      const at = Date.now();

      const [renewed] = sql.exec(
        `UPDATE visitor SET expires=max(expires,?)
        WHERE digest=? AND expires>? AND writer NOT IN (SELECT writer FROM removal)
        RETURNING writer`,
        (Math.floor(at / 1000) + this.lifetime) * 1000,
        credential.hash,
        at,
      );

      if (!renewed) {
        return deny();
      }

      await this.storage.sync();

      return new Response(parse(Writer, renewed["writer"]), {
        headers: { "Set-Cookie": credential.renew() },
      });
    }

    const profile = () => {
      const [row] = sql.exec(
        "SELECT writer,version,expires FROM visitor WHERE digest = ? AND expires > ? AND writer NOT IN (SELECT writer FROM removal)",
        credential.hash,
        Date.now(),
      );

      return row;
    };

    const visitor = () => {
      const row = profile();

      return row ? parse(Writer, row["writer"]) : undefined;
    };

    if (
      (action === "report" && request.method === "POST") ||
      (action === "replay" && request.method === "GET")
    ) {
      return this.readPosition(request, Number(url.pathname.split("/")[3]), visitor);
    }

    const row = profile();
    const writer = row && parse(Writer, row["writer"]);
    const deadline = () => parse(number(), profile()?.["expires"] ?? 0);

    if (writer && action === "undo" && request.method === "POST") {
      return this.undo(request, Number(url.pathname.split("/")[3]), writer, deadline);
    }

    if (writer && action === "presence" && request.headers.get("Upgrade") === "websocket") {
      return this.presence(writer, deadline);
    }

    if (writer && action === "removed") {
      return Response.json([...this.removedInk()], { headers: { "Cache-Control": "no-store" } });
    }

    return writer
      ? new Response(writer, { headers: { "X-Profile-Version": String(row["version"]) } })
      : deny();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);

    if (url.hostname !== "localhost" || !url.port || url.protocol !== "http:") {
      return new Response(null, { status: 403 });
    }

    if (url.pathname === "/presence") {
      if (
        request.method !== "GET" ||
        request.headers.get("Origin") !== url.origin ||
        request.headers.get("Upgrade") !== "websocket"
      ) {
        return deny();
      }

      return env.CANVAS.getByName(Drawing.name).fetch(
        new Request(`https://profiles.invalid/presence/${url.port}`, {
          headers: { Upgrade: "websocket", cookie: request.headers.get("cookie") ?? "" },
        }),
      );
    }

    if (url.pathname === "/profile/rotate") {
      if (
        request.method !== "POST" ||
        request.headers.get("Origin") !== url.origin ||
        request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
        request.headers.get("X-Canvas-Profile") !== "rotate"
      ) {
        return deny();
      }

      return env.CANVAS.getByName(Drawing.name).fetch(
        new Request(`https://profiles.invalid/rotate/${url.port}`, {
          method: "POST",
          headers: { cookie: request.headers.get("cookie") ?? "" },
        }),
      );
    }

    if (/^\/replay\/(0|[1-9]\d{0,15})$/u.test(url.pathname)) {
      if (request.method !== "GET" || request.headers.get("Sec-Fetch-Site") !== "same-origin") {
        return deny();
      }

      return env.CANVAS.getByName(Drawing.name).fetch(
        new Request(`https://profiles.invalid/replay/${url.port}/${url.pathname.slice(8)}`, {
          signal: request.signal,
          headers: {
            cookie: request.headers.get("cookie") ?? "",
            "X-Canvas-History": request.headers.get("X-Canvas-History") ?? "",
          },
        }),
      );
    }

    if (/^\/(reports|undo)\/[1-9]\d{0,15}$/u.test(url.pathname)) {
      if (
        request.method !== "POST" ||
        request.headers.get("Origin") !== url.origin ||
        request.headers.get("Sec-Fetch-Site") !== "same-origin"
      ) {
        return deny();
      }

      const action = url.pathname.startsWith("/undo/") ? "undo" : "report";
      const position = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);

      return env.CANVAS.getByName(Drawing.name).fetch(
        new Request(`https://profiles.invalid/${action}/${url.port}/${position}`, {
          method: "POST",
          signal: request.signal,
          headers: {
            cookie: request.headers.get("cookie") ?? "",
            "X-Canvas-History": request.headers.get("X-Canvas-History") ?? "",
            "X-Canvas-Stroke": request.headers.get("X-Canvas-Stroke") ?? "",
          },
        }),
      );
    }

    if (
      (url.pathname === "/profile/status" || url.pathname === "/profile/removed") &&
      request.method === "GET"
    ) {
      if (url.pathname === "/profile/removed") {
        return env.CANVAS.getByName(Drawing.name).fetch(
          new Request(`https://profiles.invalid/removed/${url.port}`, {
            headers: { cookie: request.headers.get("cookie") ?? "" },
          }),
        );
      }

      const result = await identify(env, request, false);

      return new Response(null, {
        status: result.ok ? 204 : result.status === 403 ? 403 : 503,
        headers: {
          "Cache-Control": "no-store",
          ...(result.status === 403 && { "X-Canvas-Profile": "denied" }),
        },
      });
    }

    if (url.pathname !== "/" || request.method !== "GET") {
      return app.fetch(request, env);
    }

    const result = await identify(env, request, true);

    if (result.status === 503) {
      return result;
    }

    const headers = new Headers({
      "Cache-Control": "no-store",
      "Content-Type": "text/html; charset=utf-8",
    });

    if (!result.ok) {
      return new Response(null, { status: 403, headers });
    }

    const cookie = result.headers.get("Set-Cookie");

    if (cookie) {
      headers.set("Set-Cookie", cookie);
    }

    return new Response(
      Uint8Array.from(atob(env.HTML), (char) => char.charCodeAt(0)),
      { headers },
    );
  },
};
