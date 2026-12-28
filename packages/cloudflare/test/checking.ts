import { time } from "./time.ts";

import { hosted } from "../../server/test/host-canvases.ts";
import { Checker as Shipped } from "../src/checker.ts";
import type { ObjectState } from "../src/platform.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const app = cloudflareServer<Bindings>({
  ...hosted,
  person: async (_request, { CANVAS }) => {
    const answer = await CANVAS.getByName("plan").fetch(new Request("https://test.invalid/person"));

    if (!answer.ok) {
      throw new Error(`The canvas could not name the person: ${answer.status}`);
    }

    return { id: await answer.text() };
  },
});

const MiB = 1024 * 1024;

let checker = "honest";
let person = "you";

// oxlint-disable-next-line no-console -- The test reads what the operator reads.
console.error = console.log;

export class Canvas extends app.Canvas {
  readonly #sql: ObjectState["storage"]["sql"];

  constructor(state: ObjectState, env: Bindings) {
    const { sql } = state.storage;

    sql.exec("CREATE TABLE IF NOT EXISTS test (ahead INTEGER, checker TEXT, person TEXT)");

    for (const row of sql.exec("SELECT ahead, checker, person FROM test")) {
      time.ahead = Number(row["ahead"]);
      checker = String(row["checker"]);
      person = String(row["person"]);
    }

    super(state, env);
    this.#sql = sql;
    // oxlint-disable-next-line no-console -- The test counts the starts of the object.
    console.log("the object starts");
  }

  override readonly fetch = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);

    if (pathname === "/test") {
      time.ahead += Number(searchParams.get("pass"));
      person = searchParams.get("person") ?? "you";
      checker = searchParams.get("checker") ?? "honest";
      this.#sql.exec("DELETE FROM test");
      this.#sql.exec("INSERT INTO test VALUES (?, ?, ?)", time.ahead, checker, person);

      return new Response("done");
    }

    if (pathname === "/person") {
      return new Response(person);
    }

    if (pathname === "/snapshots") {
      const rows = this.#sql.exec("SELECT state, position FROM snapshot ORDER BY position");

      return Response.json([...rows].map((row) => row["state"]));
    }

    if (pathname === "/spoil-log") {
      this.#sql.exec(
        "UPDATE entry SET entry = zeroblob(9) WHERE position < (SELECT max(position) FROM snapshot)",
      );

      return new Response("done");
    }

    return super.fetch(request);
  };
}

/** The shipped one, or one that takes all the memory that both objects have. */
export class Checker extends Shipped {
  override async fetch(request: Request): Promise<Response> {
    if (checker === "broken") {
      return new Response("it cannot start", { status: 500 });
    }

    if (checker === "greedy") {
      const all: Array<Uint8Array> = [];

      // oxlint-disable-next-line no-console -- The test counts the tries.
      console.log("a greedy check");

      while (all.length < 1000) {
        all.push(new Uint8Array(MiB).fill(1));
      }
    }

    return super.fetch(request);
  }
}

export default {
  fetch(request: Request, env: Bindings): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/fault") {
      return env.CHECKER.getByName("plan").fetch(request);
    }

    return ["/test", "/snapshots", "/spoil-log"].includes(pathname)
      ? env.CANVAS.getByName("plan").fetch(request)
      : app.fetch(request, env);
  },
};
