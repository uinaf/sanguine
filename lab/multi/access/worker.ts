import { randomUUID } from "node:crypto";
import { profileCookie } from "./cookie.ts";
import { publicEntry } from "./public-entry.ts";
import { instance, number, parse, safeParse } from "valibot";
import { signPass } from "../../../packages/access/src/access.ts";
import { seconds } from "../../../packages/access/src/limits.ts";
import { readAsked } from "../../../packages/cloudflare/src/asked.ts";
import { openObjectRooms, seat } from "../../../packages/cloudflare/src/canvas.ts";
import { openPasses } from "../../../packages/server/src/passes.ts";
import { type Bindings, cloudflareServer } from "../../../packages/cloudflare/src/server.ts";
import type { ObjectState } from "../../../packages/cloudflare/src/platform.ts";
import { Drawing } from "../../page/stroke.ts";
import { maxPeers, profileSeconds, shortProfileSeconds, StrokeId, Writer } from "../limits.ts";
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

    return result.ok ? { id: parse(Writer, await result.text()) } : null;
  },
});

export class Canvas {
  readonly rooms;
  readonly passes = openPasses(Date.now).passes;
  readonly abort;
  readonly lifetime;
  readonly storage;
  readonly connections = new Map<() => void, string>();
  constructor(state: ObjectState, env: Env) {
    this.rooms = openObjectRooms(state, env, {
      passes: this.passes,
      connections: maxPeers,
      forReaders: () => {
        const hidden = this.removedInk();

        return hidden.size ? (raw) => publicEntry(raw, hidden) : undefined;
      },
    }).rooms;
    this.abort = (reason: string) => state.abort(reason);
    this.lifetime = env.SHORT_PROFILE === "yes" ? shortProfileSeconds : profileSeconds;
    this.storage = state.storage;
    this.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS removed_ink (stroke TEXT PRIMARY KEY) STRICT",
    );
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS visitor (
      digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
    ) STRICT`);
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS removal (
      writer TEXT PRIMARY KEY REFERENCES visitor(writer), request BLOB UNIQUE NOT NULL
    ) STRICT`);
  }

  private removedInk() {
    return new Set(
      Array.from(this.storage.sql.exec("SELECT stroke FROM removed_ink"), (row) =>
        parse(StrokeId, row["stroke"]),
      ),
    );
  }

  protected finishRemoval(removal: EndAccess) {
    return this.rooms.endAccess(Drawing.name, removal);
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

      const id = parse(Writer, asked.person);

      const deadline = () => {
        const [row] = this.storage.sql.exec(
          "SELECT expires FROM visitor WHERE writer = ? AND writer NOT IN (SELECT writer FROM removal)",
          id,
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
          can: ["view", "edit"],
          secrets: this.passes.secrets,
        });

        return deadline() >= end && Date.now() < end ? pass : "";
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
        asked,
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
      const { hash, cookie } = cookies.issue();
      const writer = `Visitor-${randomUUID().slice(0, 8)}`;
      sql.exec(
        "INSERT INTO visitor VALUES (?, ?, ?)",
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

    const [row] = sql.exec(
      "SELECT writer FROM visitor WHERE digest = ? AND expires > ? AND writer NOT IN (SELECT writer FROM removal)",
      credential.hash,
      Date.now(),
    );

    if (row && action === "removed") {
      return Response.json([...this.removedInk()], { headers: { "Cache-Control": "no-store" } });
    }

    return row ? new Response(parse(Writer, row["writer"])) : deny();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);

    if (url.hostname !== "localhost" || !url.port || url.protocol !== "http:") {
      return new Response(null, { status: 403 });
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
