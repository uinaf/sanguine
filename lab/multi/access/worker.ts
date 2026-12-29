import { randomUUID } from "node:crypto";
import { profileCookie } from "./cookie.ts";
import { parse } from "valibot";
import { type Bindings, cloudflareServer } from "../../../packages/cloudflare/src/server.ts";
import type { ObjectState } from "../../../packages/cloudflare/src/platform.ts";
import { Drawing } from "../../page/stroke.ts";
import { profileSeconds, Writer } from "../limits.ts";

export { Checker } from "../../../packages/cloudflare/src/checker.ts";

type Env = Bindings & { HTML: string };

const deny = () => new Response(null, { status: 403 });

const identify = (env: Env, request: Request, create: boolean) => {
  const { port } = new URL(request.url);

  return env.CANVAS.getByName(Drawing.name).fetch(
    new Request(`https://profiles.invalid/${create ? "open" : "check"}/${port}`, {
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
  readonly room;
  readonly storage;
  constructor(state: ObjectState, env: Bindings) {
    this.room = new app.Canvas(state, env);
    this.storage = state.storage;
    this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS visitor (
      digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL
    ) STRICT`);
  }

  async fetch(request: Request) {
    const url = new URL(request.url);

    if (url.origin !== "https://profiles.invalid") {
      return this.room.fetch(request);
    }

    const [, action, port] = url.pathname.split("/");
    const cookies = profileCookie(Number(port));
    const credential = cookies.read(request.headers.get("cookie"));

    const { sql } = this.storage;

    if (credential.status === "absent" && action === "open") {
      const { hash, cookie } = cookies.issue();
      const writer = `Visitor-${randomUUID().slice(0, 8)}`;
      sql.exec(
        "INSERT INTO visitor VALUES (?, ?, ?)",
        hash,
        writer,
        Date.now() + profileSeconds * 1000,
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

    const [row] = sql.exec(
      "SELECT writer FROM visitor WHERE digest = ? AND expires > ?",
      credential.hash,
      Date.now(),
    );

    return row ? new Response(parse(Writer, row["writer"])) : deny();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);

    if (url.hostname !== "localhost" || !url.port || url.protocol !== "http:") {
      return new Response(null, { status: 403 });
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
