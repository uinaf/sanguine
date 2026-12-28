import {
  array,
  integer,
  literal,
  maxValue,
  minValue,
  number,
  object,
  optional,
  parse,
  pipe,
  safeParse,
  strictObject,
  string,
  length,
} from "valibot";

const coordinate = pipe(number(), integer(), minValue(-64), maxValue(64));
const Stroke = strictObject({ points: pipe(array(coordinate), length(4)) });

type Namespace = { getByName(name: string): { fetch(request: Request): Promise<Response> } };

type Sql = { exec(query: string, ...values: Array<string>): Iterable<Record<string, string>> };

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
    this.sql.exec("CREATE TABLE IF NOT EXISTS run (id TEXT PRIMARY KEY, phase TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS traffic (path TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS ink (author TEXT, points TEXT)");
  }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname;

    if (path === "/probe-room") {
      return globalThis.fetch("http://127.0.0.1/room");
    }

    if (path === "/human") {
      this.sql.exec("INSERT INTO ink VALUES ('human','[0,0,1,1]')");

      return new Response("saved");
    }

    if (path === "/read") {
      return Response.json([...this.sql.exec("SELECT * FROM ink ORDER BY rowid")]);
    }

    if (path === "/traffic") {
      return Response.json(
        [...this.sql.exec("SELECT path FROM traffic ORDER BY rowid")].map((row) => row["path"]),
      );
    }

    const { grant, input } = parse(
      object({ grant: optional(string()), input: string() }),
      await request.json(),
    );

    const [run] = this.sql.exec("SELECT * FROM run");

    if (path === "/claim" && !run && ["draw", "interrupt", "startup"].includes(input)) {
      this.sql.exec("INSERT INTO run VALUES (?, 'active')", input);

      return new Response("authorized");
    }

    if (path !== "/claim") {
      this.sql.exec("INSERT INTO traffic VALUES (?)", path);
    }

    if (!run || grant !== run["id"] || run["phase"] !== "active") {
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

      if (!stroke.success) {
        return new Response("invalid path");
      }

      this.sql.exec("INSERT INTO ink VALUES ('pip',?)", JSON.stringify(stroke.output.points));

      return new Response("committed");
    }

    return new Response("denied");
  }
}
