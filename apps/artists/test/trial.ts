import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import {
  nonEmpty,
  number,
  object,
  optional,
  parse,
  pipe,
  strictObject,
  strictTuple,
  string,
} from "valibot";
import { expect, onTestFinished } from "vite-plus/test";
import { Drawing, Stroke } from "../../../lab/page/stroke.ts";
import { openOn, startRun } from "../../../packages/client/src/inside.ts";
import { newAgentTabs, sees } from "../../../packages/server/test/harness.ts";
import { inkOf } from "../src/ink.ts";

const id = pipe(string(), nonEmpty());

const Call = strictObject({
  input: string(),
  grant: optional(id),
  operation: optional(strictTuple([id, id, id])),
});

/** A single scripted OpenCode turn against the real local SQLite room. */
export async function openTrial() {
  const { openTab } = await newAgentTabs();
  const pages = new AsyncDisposableStack();
  onTestFinished(() => pages.disposeAsync());

  const owner = pages.use(
    await openOn(Drawing, Drawing.name, openTab(Drawing.name, { id: "ann" })),
  );

  await owner.loaded;
  const blanks = await owner.edit([Stroke.create({ ink: "" }), Stroke.create({ ink: "" })]);

  if (blanks.status !== "saved") {
    throw new Error(blanks.message);
  }

  const { nodes } = blanks;

  const artist = pages.use(
    await openOn(
      Drawing,
      Drawing.name,
      openTab(Drawing.name, { id: "Pip", agent: { personId: "ann" } }),
    ),
  );

  await artist.loaded;
  const run = await startRun(artist, { name: "Draw a feather", plannedObjects: 2 });
  const trial = crypto.randomUUID();
  const grant = crypto.randomUUID();
  let expiresAt: number | undefined;

  const lines = [
    inkOf({ points: [2, 4, 6, 8], color: "red" }),
    inkOf({ points: [6, 8, 9, 6], color: "white" }),
  ];

  let finished = false;
  let session: string | undefined;
  const stored = new Map<string, string>();
  const marks = () => owner.list(Stroke, (stroke) => stroke.ink !== "");

  async function answer(path: string, body: string) {
    const call = parse(Call, JSON.parse(body));

    if (finished || run.stopped.aborted) {
      return "disabled";
    }

    if (path === "/claim" && call.input === "draw" && expiresAt === undefined) {
      expiresAt = Date.now() + 15_000;

      return JSON.stringify({ grant, expiresAt });
    }

    if (expiresAt === undefined || Date.now() >= expiresAt || call.grant !== grant) {
      return "disabled";
    }

    if (path === "/model") {
      return "allowed";
    }

    if (!call.operation) {
      return "denied";
    }

    const [current] = call.operation;

    if (path === "/observe" && !session && !marks().length) {
      session = current;

      return "empty";
    }

    if (session !== current) {
      return "denied";
    }

    if (path === "/finish" && stored.size === lines.length) {
      await run.end("finished");
      finished = true;

      return "finished";
    }

    if (path !== "/draw") {
      return "denied";
    }

    const key = JSON.stringify(call.operation);

    if (stored.has(key)) {
      return stored.get(key) === call.input ? "committed" : "denied";
    }

    const slot = nodes[stored.size];

    if (!slot || call.input !== JSON.stringify(lines[stored.size])) {
      return "denied";
    }

    const line = run.canvas.get(Stroke, slot.id);

    if (!line || line.ink !== "") {
      return "denied";
    }

    const saved = await run.canvas.edit(Stroke.update(line, { ink: call.input }));

    if (saved.status !== "saved") {
      return "denied";
    }

    stored.set(key, call.input);

    return "committed";
  }

  const failures: Array<unknown> = [];

  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.headers["x-trial"] !== trial) {
      response.writeHead(403).end();

      return;
    }

    void text(request)
      .then((body) => answer(request.url ?? "", body))
      .then(
        (result) => response.end(result),
        (error: unknown) => {
          failures.push(error);
          response.writeHead(500).end("disabled");
        },
      );
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  pages.defer(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = parse(object({ port: number() }), server.address());

  return {
    failures,
    port: address.port,
    trial,
    marks,
    waitForLines: () => sees(() => marks().length, lines.length),
    async moveAndUndo() {
      const first = owner.get(Stroke, nodes[0].id);

      if (!first) {
        throw new Error("No feather");
      }

      const moved = JSON.stringify({ ...lines[0], x: 10 });
      expect(await owner.edit(Stroke.update(first, { ink: moved }))).toMatchObject({
        status: "saved",
      });
      expect(await owner.undo(run.number)).toMatchObject({ status: "saved" });
      await sees(() => marks().length, 1);
    },
  };
}
