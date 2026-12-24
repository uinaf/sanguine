import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { once } from "node:events";

import type { Command, Lab } from "./commands.ts";
import { type Facts, openWitness } from "./facts.ts";
import { type Film, shoot } from "./film.ts";
import { openLabServer } from "./server.ts";
import { openWire, type Weather } from "./wire.ts";

const host = "127.0.0.1";

export type Sight = {
  readonly checkout: string;
  readonly server: "up" | "down";
  readonly connections: number;
  readonly weather: Weather;
  readonly facts: Facts;
  /** The last saved session that was asked for. */
  readonly film: string | null;
};

export type Panel = {
  readonly address: string;
  readonly sight: () => Promise<Sight>;
  readonly close: () => Promise<void>;
};

export type PanelOptions = {
  readonly checkout: string;
  readonly port: number;
  readonly storage: string;
  readonly commands: ReadonlyArray<Command>;
};

const pageFile = (name: string): Promise<string> =>
  readFile(join(import.meta.dirname, "../page", name), "utf8");

async function readPage(): Promise<ReadonlyMap<string, { type: string; body: string }>> {
  const [html, css, script] = await Promise.all(
    ["index.html", "page.css", "page.ts"].map(pageFile),
  );

  return new Map([
    ["/panel", { type: "text/html; charset=utf-8", body: html ?? "" }],
    ["/panel/page.css", { type: "text/css; charset=utf-8", body: css ?? "" }],
    [
      "/panel/page.js",
      { type: "text/javascript; charset=utf-8", body: stripTypeScriptTypes(script ?? "") },
    ],
  ]);
}

/**
 * The panel, the wire and the sample app on one port of this machine. It listens on the loopback
 * address only, and no setting changes that.
 */
export async function openPanel(options: PanelOptions): Promise<Panel> {
  const { checkout, port, storage, commands } = options;
  const files = await readPage();
  const server = await openLabServer(checkout, storage);
  const witness = openWitness(server.file);
  const lab: Lab = { server, wire: openWire(server.port, witness) };
  const hosts = new Set([`${host}:${port}`, `localhost:${port}`]);
  let film: { id: string; film: Film } | undefined;
  let films = 0;
  let last: Promise<unknown> = Promise.resolve();

  /** One at a time, so a kill during a start has one meaning. */
  function inTurn<T>(act: () => Promise<T> | T): Promise<T> {
    const next = last.then(act);

    last = next.catch(() => {});

    return next;
  }

  const sight = async (): Promise<Sight> => ({
    checkout,
    server: (await server.isUp()) ? "up" : "down",
    connections: lab.wire.connections(),
    weather: lab.wire.weather(),
    facts: witness.facts(),
    film: film?.id ?? null,
  });

  /** Another site can reach a local port through the browser, so it must not give commands. */
  const isOwn = ({ headers }: IncomingMessage): boolean =>
    hosts.has(headers.host ?? "") &&
    (headers.origin === undefined || hosts.has(headers.origin.replace("http://", "")));

  function forward(asked: IncomingMessage, response: ServerResponse): void {
    if (lab.wire.weather().isOffline) {
      asked.socket.destroy();

      return;
    }

    const { method, url } = asked;
    const next = request({ host, port: server.port, method, path: url }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });

    next.once("error", () => {
      asked.socket.destroy();
    });
    asked.pipe(next);
  }

  async function answer(asked: IncomingMessage, response: ServerResponse): Promise<void> {
    const { method, url = "" } = asked;

    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify(body));
    };

    if (!isOwn(asked)) {
      reply(403, { problem: "the panel answers only its own page and this machine" });

      return;
    }

    const file = files.get(url);

    if (file !== undefined) {
      response.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
      response.end(file.body);
    } else if (url === "/panel/sight") {
      reply(200, await sight());
    } else if (url === "/panel/commands") {
      reply(200, commands.map(({ name, label, says }) => ({ name, label, says })));
    } else if (url === "/panel/film") {
      reply(film === undefined ? 404 : 200, film?.film ?? { problem: "no session was replayed" });
    } else if (url === "/panel/replay" && method === "POST") {
      const next = await shoot((await text(asked)).trim());

      film = { id: String((films += 1)), film: next };
      reply(200, { verdict: next.verdict, frames: next.frames.length, digest: next.digest });
    } else if (url.startsWith("/panel")) {
      const command = commands.find(({ name }) => url === `/panel/do/${name}`);

      if (command === undefined || method !== "POST") {
        reply(404, { problem: "the panel does not know this" });

        return;
      }

      await inTurn(() => command.run(lab));
      reply(200, await sight());
    } else {
      forward(asked, response);
    }
  }

  const door = createServer((asked, response) => {
    answer(asked, response).catch((error: unknown) => {
      const problem = error instanceof Error ? error.message : String(error);

      if (!response.headersSent) {
        response.writeHead(500, { "content-type": "application/json" });
      }

      response.end(JSON.stringify({ problem }));
    });
  });

  door.on("upgrade", (asked, socket, head) => {
    if (asked.url !== "/canvas" || asked.headers.origin === undefined || !isOwn(asked)) {
      socket.destroy();

      return;
    }

    lab.wire.connect(asked, socket, head);
  });

  door.listen(port, host);
  await once(door, "listening");

  try {
    await server.start();
  } catch (error) {
    door.close();
    await server.kill();

    throw error;
  }

  return {
    sight,
    address: `http://${host}:${port}`,
    close: async () => {
      await inTurn(() => server.kill());
      lab.wire.cut();
      door.close();
      door.closeAllConnections();
    },
  };
}
