import {
  check,
  literal,
  nonEmpty,
  number,
  object,
  optional,
  parse,
  picklist,
  pipe,
  regex,
  safeParse,
  strictObject,
  strictTuple,
  string,
} from "valibot";

import { inkOf } from "../src/ink.ts";

const id = pipe(string(), nonEmpty());
const operationKey = strictTuple([id, id, id]);

const Stroke = strictObject({
  d: pipe(
    string(),
    regex(/^M-?\d+ -?\d+(?:L-?\d+ -?\d+|(?:C-?[\d.]+(?: -?[\d.]+){5})+)$/u),
    check((d) => (d.match(/-?[\d.]+/gu) ?? []).every((n) => Math.abs(Number(n)) <= 64)),
  ),
  x: literal(0),
  y: literal(0),
  width: literal(2),
  color: picklist(["white", "red"]),
});

type Namespace = { getByName(name: string): { fetch(request: Request): Promise<Response> } };

type Sql = {
  exec(query: string, ...values: Array<string | number>): Iterable<Record<string, string | number>>;
};

export default {
  async fetch(request: Request, env: { ROOM: Namespace; ARTIST: Namespace }) {
    const path = new URL(request.url).pathname;

    if (path === "/denied") {
      return globalThis.fetch("http://denied.invalid/");
    }

    if (["/human", "/read", "/traffic", "/probe-room", "/end-grant"].includes(path)) {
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

    if (path === "/end-grant") {
      this.sql.exec("UPDATE run SET expires = 0");

      return new Response("ended");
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

    if (path === "/claim") {
      this.sql.exec("DELETE FROM run WHERE expires <= ?", Date.now());
    }

    const [run] = this.sql.exec("SELECT * FROM run");

    if (
      path === "/claim" &&
      !run &&
      [
        "draw",
        "interrupt",
        "hold",
        "startup",
        "expired",
        "cancel",
        "repeat",
        "revoke",
        "withdraw",
        "stall",
        "nine",
        "ten",
        "back",
      ].includes(input)
    ) {
      const lifetimes = new Map([
        ["expired", 0],
        ["stall", 5000],
        ["hold", 3_600_000],
      ]);

      const lifetime = lifetimes.get(input) ?? 15_000;
      const expiresAt = Date.now() + lifetime;
      this.sql.exec("INSERT INTO run VALUES (?, 'active', ?)", input, expiresAt);

      return Response.json({ grant: input, expiresAt });
    }

    if (path !== "/claim") {
      this.sql.exec("INSERT INTO traffic VALUES (?)", path);
    }

    if (path === "/inspect" && grant === "revoke") {
      this.sql.exec("UPDATE run SET phase='revoked'");

      return new Response("disabled");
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

      const key = JSON.stringify([grant, ...operation]);
      const content = JSON.stringify(stroke.output);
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
