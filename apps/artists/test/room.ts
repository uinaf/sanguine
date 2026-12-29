import {
  literal,
  nonEmpty,
  number,
  object,
  optional,
  parse,
  picklist,
  pipe,
  safeParse,
  strictObject,
  strictTuple,
  string,
} from "valibot";

import { inkOf } from "../src/ink.ts";

const id = pipe(string(), nonEmpty());
const operationKey = strictTuple([id, id, id]);

const Stroke = strictObject({
  d: string(),
  color: picklist(["white", "red"]),
  x: literal(0),
  y: literal(0),
  width: literal(2),
});

type Namespace = { getByName(name: string): { fetch(request: Request): Promise<Response> } };

type Sql = {
  exec(query: string, ...values: Array<string | number>): Iterable<Record<string, string | number>>;
};

export default {
  async fetch(request: Request, env: { ROOM: Namespace; ARTIST: Namespace }) {
    const path = new URL(request.url).pathname;

    if (["/human", "/read", "/traffic", "/probe-room"].includes(path)) {
      return env.ROOM.getByName("canvas").fetch(request);
    }

    try {
      return await env.ARTIST.getByName("pip").fetch(request);
    } catch (error) {
      return new Response(String(error), { status: 503 });
    }
  },
};

export class Room {
  readonly sql: Sql;
  constructor(state: { storage: { sql: Sql } }) {
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS run (id TEXT PRIMARY KEY, phase TEXT, expires INTEGER)",
    );
    this.sql.exec("CREATE TABLE IF NOT EXISTS traffic (path TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS ink (author TEXT, ink TEXT, operation TEXT UNIQUE)");
  }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname;

    if (path === "/probe-room") {
      return globalThis.fetch("http://127.0.0.1/room");
    }

    if (path === "/human") {
      const ink = inkOf({ points: [0, 0, 1, 1], color: "white" });
      this.sql.exec("INSERT INTO ink (author, ink) VALUES ('human',?)", JSON.stringify(ink));

      return new Response("saved");
    }

    if (path === "/read") {
      return Response.json([...this.sql.exec("SELECT author, ink FROM ink ORDER BY rowid")]);
    }

    if (path === "/traffic") {
      return Response.json(
        [...this.sql.exec("SELECT path FROM traffic ORDER BY rowid")].map((row) => row["path"]),
      );
    }

    const { grant, input, operation } = parse(
      object({ grant: optional(string()), input: string(), operation: optional(operationKey) }),
      await request.json(),
    );

    const [run] = this.sql.exec("SELECT * FROM run");

    if (
      path === "/claim" &&
      !run &&
      ["draw", "interrupt", "startup", "expired", "cancel", "repeat"].includes(input)
    ) {
      const expiresAt = input === "expired" ? Date.now() : Date.now() + 15_000;
      this.sql.exec("INSERT INTO run VALUES (?, 'active', ?)", input, expiresAt);

      return Response.json({ grant: input, expiresAt });
    }

    if (path !== "/claim") {
      this.sql.exec("INSERT INTO traffic VALUES (?)", path);
    }

    const expires = safeParse(number(), run?.["expires"]);

    if (
      !run ||
      grant !== run["id"] ||
      run["phase"] !== "active" ||
      !expires.success ||
      Date.now() >= expires.output
    ) {
      return new Response("disabled");
    }

    if (path === "/observe") {
      return new Response("empty");
    }

    if (path === "/model") {
      return new Response("allowed");
    }

    if (
      path === "/inspect" &&
      safeParse(strictObject({ x: literal(4), y: literal(5) }), JSON.parse(input)).success
    ) {
      return new Response("clear");
    }

    if (path === "/finish") {
      this.sql.exec("UPDATE run SET phase='finished'");

      return new Response("finished");
    }

    if (path === "/draw") {
      const stroke = safeParse(Stroke, JSON.parse(input));

      if (!stroke.success || !operation) {
        return new Response("invalid path");
      }

      const { d, color } = stroke.output;
      const points = /^M(-?\d+) (-?\d+)L(-?\d+) (-?\d+)$/u.exec(d)?.slice(1).map(Number);

      if (!points) {
        return new Response("invalid path");
      }

      let ink;

      try {
        ink = inkOf({ points, color });
      } catch {
        return new Response("invalid path");
      }

      const key = JSON.stringify([grant, ...operation]);
      const content = JSON.stringify(ink);
      this.sql.exec(
        "INSERT INTO ink VALUES ('pip',?,?) ON CONFLICT(operation) DO NOTHING",
        content,
        key,
      );
      const [saved] = this.sql.exec("SELECT ink FROM ink WHERE operation = ?", key);

      return new Response(saved?.["ink"] === content ? "committed" : "denied");
    }

    return new Response("denied");
  }
}
