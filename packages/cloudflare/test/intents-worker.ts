import { clock, time } from "./time.ts";
import { defineAgent } from "@sanguine.build/client/agent";
import type { Change, OneOrMore } from "@sanguine.build/core/define";
import { parse, parseJson, picklist, pipe, string } from "valibot";

import { Task, Weeks } from "../../server/test/planner.ts";
import { canvasClass } from "../src/canvas.ts";
import { type Operations, operationsOf } from "../src/intents.ts";
import type { ObjectState } from "../src/platform.ts";
import type { Bindings } from "../src/server.ts";

Math.random = () => 0;

const mostIntents = 3;

const Trouble = picklist([
  "",
  "entry fails",
  "entry and proof fail",
  "entry loses its answer",
  "proof fails",
  "intent fails",
  "intent sync fails",
  "intent sync waits",
]);

const Text = pipe(string(), parseJson(), string());

type Work = Operations & { readonly remove: (id: string) => OneOrMore<Change> };

let work: Work | undefined;
let asked = 0;
let isRevoked = false;
let finish = Promise.withResolvers<void>();

const pip = defineAgent(Weeks, {
  ...{ name: "Pip", task: "Add what the test asks for" },
  run: async (canvas, stopped) => {
    const operations = operationsOf(canvas) ?? fail("no operations");
    const task = canvas.list(Task)[0];

    finish = Promise.withResolvers();
    work = { ...operations, remove: () => Task.remove(task ?? fail("no task")) };
    stopped.addEventListener("abort", () => finish.resolve());
    await finish.promise;
  },
});

const pop = defineAgent(Weeks, {
  ...{ name: "Pop", task: "Wait until somebody stops it" },
  run: (_, stopped) =>
    new Promise<void>((resolve) => {
      stopped.addEventListener("abort", () => resolve());
    }),
});

const Shipped = canvasClass({
  ...{ canvases: [Weeks], agents: [pip, pop], objectBytes: undefined, mostIntents, clock },
});

function fail(why: string): never {
  throw new Error(why);
}

async function answerOf<Answer>(work: Promise<Answer> | undefined): Promise<Response> {
  try {
    return Response.json(await work);
  } catch (error) {
    return Response.json(String(error));
  }
}

function breakable({ storage }: ObjectState) {
  let trouble: (typeof Trouble)["options"][number] = "";
  let released = Promise.withResolvers<void>();
  let isBroken = false;
  let losesAnswer = false;
  let intentSync: "fails" | "waits" | undefined;

  const watched: ObjectState["storage"] = {
    sql: {
      get databaseSize() {
        return storage.sql.databaseSize;
      },
      exec: (query, ...values) => {
        if (query.startsWith("INSERT INTO agent_intent")) {
          intentSync = ({ "intent sync fails": "fails", "intent sync waits": "waits" } as const)[
            String(trouble)
          ];

          if (trouble === "intent fails") {
            throw new Error("the disk is away");
          }
        }

        if (query.startsWith("INSERT INTO entry")) {
          isBroken ||= trouble.startsWith("entry");

          if (trouble === "entry fails" || trouble === "entry and proof fail") {
            throw new Error("the disk is away");
          }

          losesAnswer = trouble === "entry loses its answer";
        }

        return storage.sql.exec(query, ...values);
      },
    },
    transactionSync: (save) => storage.transactionSync(save),
    get: (key) =>
      key === "holds" && (time.standsAt !== undefined || trouble === "entry and proof fail")
        ? Promise.resolve("nobody knows")
        : storage.get(key),
    put: async (key, value) => {
      if (trouble === "proof fails" || trouble === "entry and proof fail") {
        throw new Error("this instance is old");
      }

      await storage.put(key, value);
    },
    sync: async () => {
      const [isLost, how] = [losesAnswer, intentSync];

      [losesAnswer, intentSync] = [false, undefined];
      await storage.sync();

      if (how === "fails") {
        throw new Error("nobody knows if the disk has it");
      }

      if (isLost) {
        trouble = "";
        await new Promise(() => {});
      }

      if (how === "waits") {
        await released.promise;
      }
    },
  };

  return {
    storage: watched,
    isBroken: () => isBroken,
    begin: (next: typeof trouble) => {
      trouble = next;
      released.resolve();
      released = Promise.withResolvers();
    },
  };
}

/** The shipped object of a canvas, with intents. Only the test can ask for the other paths. */
export class Canvas extends Shipped {
  readonly #sql: ObjectState["storage"]["sql"];
  readonly #disk: ReturnType<typeof breakable>;

  constructor(state: ObjectState, env: Bindings) {
    const disk = breakable(state);

    super({ storage: disk.storage, abort: (reason) => state.abort(reason) }, env);
    this.#sql = state.storage.sql;
    this.#disk = disk;
  }

  override readonly fetch = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);

    if (!pathname.startsWith("/test/")) {
      return super.fetch(request);
    }

    const read = (name: string) => parse(Text, searchParams.get(name) ?? '""');
    const [operation, payload] = [read("operation"), read("payload")];

    const run = {
      canvas: read("canvas") || Weeks.name,
      ...{ agent: read("agent") || "Pip", person: read("person") || "ann" },
      generation: read("generation"),
    };

    const count = (table: string) =>
      Number([...this.#sql.exec(`SELECT count(*) AS count FROM ${table}`)][0]?.["count"]);

    const fence = () => Number([...this.#sql.exec("SELECT fence FROM canvas")][0]?.["fence"]);

    switch (pathname) {
      case "/test/work":
        return Response.json(work?.generation ?? null);
      case "/test/add":
      case "/test/remove": {
        const now = work ?? fail("nobody works");

        const changes =
          pathname === "/test/add"
            ? Task.create({ title: payload, week: Number(read("week") || 1) })
            : now.remove("");

        const issue = (): undefined => {
          this.#sql.exec("CREATE TABLE IF NOT EXISTS issued (operation TEXT)");
          Array.from(this.#sql.exec("INSERT INTO issued VALUES (?)", operation));

          if (read("issue") === "refuse") {
            throw new Error("the caller takes it back");
          }

          if (read("issue") === "checked" && isRevoked) {
            throw new Error("the permission is gone");
          }

          if (read("issue") === "later") {
            // @ts-expect-error -- A caller in JavaScript can return a promise.
            return Promise.resolve();
          }
        };

        const send = async () => {
          try {
            const sending = now.editAs(
              ...([operation, payload, changes] as const),
              read("issue") === "" ? undefined : issue,
            );

            asked += 1;

            const { outcome, answer } = await sending;

            return [outcome, answer?.status ?? null];
          } catch (error) {
            return [String(error), null];
          }
        };

        return Response.json(
          read("twice") === "" ? await send() : (await Promise.all([send(), send()])).flat(),
        );
      }

      case "/test/ask":
        return answerOf(this.intents?.wasSaved(run, operation, payload));
      case "/test/asked":
        return Response.json(String(asked));
      case "/test/revoke":
        isRevoked = true;
        break;
      case "/test/issued":
        this.#sql.exec("CREATE TABLE IF NOT EXISTS issued (operation TEXT)");

        return Response.json(
          Array.from(this.#sql.exec("SELECT operation FROM issued"), (row) => row["operation"]),
        );
      case "/test/forget":
        return answerOf(this.intents?.forget(run));
      case "/test/most":
        return answerOf(
          (async () => {
            canvasClass({
              ...{ canvases: [Weeks], agents: [], objectBytes: undefined },
              mostIntents: Number(read("most")),
            });

            return null;
          })(),
        );
      case "/test/finish":
        finish.resolve();
        break;
      case "/test/break":
        this.#disk.begin(parse(Trouble, read("when")));
        break;
      case "/test/clock":
        time.standsAt = read("at") === "stand" ? Date.now() : undefined;
        break;
      case "/test/advance":
        time.advance(Number(read("by")));
        break;
      case "/test/disk":
        return Response.json({
          ...{ isBroken: this.#disk.isBroken(), intents: count("agent_intent") },
          ...{ edits: count("edit"), entries: count("entry"), fence: fence() },
        });
      case "/test/cut":
        this.#sql.exec("DELETE FROM entry WHERE position < (SELECT max(position) FROM entry)");
        break;
      case "/test/restore":
        this.#sql.exec(`
          UPDATE canvas SET earlier = json_array(json_object('history', history, 'backTo',
            (SELECT head FROM log WHERE log = ''))), history = 'restored', extended = NULL
        `);
        break;
      default:
        return new Response("no such path", { status: 404 });
    }

    return Response.json(null);
  };
}

export { Checker } from "../src/checker.ts";

const addressFor = ({ pathname, searchParams }: URL): string => {
  const asked = new URLSearchParams({ canvas: Weeks.name, person: "ann" });

  if (pathname === "/test/start") {
    asked.set("agent", searchParams.get("agent") ?? "Pip");
  }

  return `https://canvas.invalid/?${asked}`;
};

export default {
  fetch: (request: Request, { CANVAS }: Bindings) => {
    const url = new URL(request.url);
    const isOurs = url.pathname.startsWith("/test/") && url.pathname !== "/test/start";

    return CANVAS.getByName(Weeks.name).fetch(
      isOurs ? request : new Request(addressFor(url), { headers: request.headers }),
    );
  },
};
