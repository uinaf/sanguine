import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from "node:http";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { openCore } from "@sanguine.build/core";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { maxBytes } from "@sanguine.build/proto/v1";
import { type Clock, openRooms, type Problem, type Rooms } from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { type WebSocket, WebSocketServer } from "ws";

import { type Access, openAccess } from "./access.ts";
import { goodbyeMs, pageMs } from "./budget.ts";
import { listen } from "./listen.ts";
import { Refusal } from "./refusal.ts";
import { type AnyAgent, openRuns } from "./runs.ts";
import { openStorage } from "./storage.ts";
import { openInnerTab } from "./tab.ts";

/** What answers for the page. The dev server of Vite fits as it is. */
export type Page = {
  readonly middlewares: RequestListener;
  readonly close: () => Promise<void>;
};

export type Options = {
  /** The id of each canvas is the name of its definition. */
  readonly canvases: readonly [AnyCanvas, ...ReadonlyArray<AnyCanvas>];
  /** Each begins only when a person asks for it on the page, and works in this process. */
  readonly agents?: ReadonlyArray<AnyAgent>;
  /**
   * Gets every request that does not begin with `/sanguine/`. The server that it is given opens no
   * port. It is there for the event `upgrade`, so the page needs no port of its own for a WebSocket.
   */
  readonly page?: (server: Server) => Promise<Page>;
  readonly port: number;
  readonly file: string;
  /** Hears what fails while the server runs. An `Error` alone belongs to no canvas. */
  readonly report: (problem: Problem | Error) => void;
  /** Hears what the agents do, in lines for the person. */
  readonly note: (line: string) => void;
};

export type LocalServer = AsyncDisposable & { readonly url: string };

const person = { id: "you" };

const ourPath = "/sanguine/";
const agentsPath = `${ourPath}agents`;

const pathOf = ({ url = "/" }: IncomingMessage): string => url.split("?", 1)[0] ?? "/";

const isOurs = (request: IncomingMessage): boolean => pathOf(request).startsWith(ourPath);

function say(response: ServerResponse, status: number, sentence: string): void {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(`${sentence}\n`);
}

function nameCanvases(canvases: ReadonlyArray<AnyCanvas>): ReadonlyMap<string, string> {
  const paths = new Map(
    canvases.map(({ name }) => [`${ourPath}canvas/${encodeURIComponent(name)}`, name]),
  );

  if (paths.size < canvases.length) {
    throw new Refusal("Two canvases have the same name. Give each definition its own.");
  }

  return paths;
}

function seat(rooms: Rooms, canvas: string, connection: WebSocket): void {
  const { receive, leave } = rooms.join(canvas, {
    sender: person,
    send: (message) => {
      connection.send(message);
    },
    close: () => {
      connection.close();
    },
  });

  connection.binaryType = "arraybuffer";
  connection.on("message", (message, isBinary) => {
    if (isBinary) {
      receive(new Uint8Array(parse(instance(ArrayBuffer), message)));
    } else {
      connection.close();
    }
  });
  connection.on("close", leave);
  connection.on("error", leave);
}

async function endsWithin(ms: number, work: Promise<unknown>): Promise<boolean> {
  const waited = new AbortController();

  try {
    return await Promise.race([
      work.then(() => true),
      sleep(ms, false, { signal: waited.signal }).catch(() => false),
    ]);
  } finally {
    waited.abort();
  }
}

async function closePage(page: Page, report: Options["report"]): Promise<void> {
  try {
    if (!(await endsWithin(pageMs, page.close()))) {
      report(new Error(`the page did not close within ${pageMs / 1000} seconds`));
    }
  } catch (error) {
    report(new Error("the page did not close", { cause: error }));
  }
}

async function sayGoodbye(sockets: WebSocketServer): Promise<void> {
  const ended = [...sockets.clients].map((connection) => {
    const { promise, resolve } = Promise.withResolvers<void>();

    connection.once("close", resolve);
    connection.close();

    return promise;
  });

  await endsWithin(goodbyeMs, Promise.all(ended));

  for (const connection of sockets.clients) {
    connection.terminate();
  }
}

/** The port opens last, so nobody comes in before everything is ready. */
export async function openLocalServer(options: Options): Promise<LocalServer> {
  const paths = nameCanvases(options.canvases);
  const agents = options.agents ?? [];
  const door: { access?: Access; page?: Page } = {};

  await using parts = new AsyncDisposableStack();

  parts.defer(async () => {
    if (door.page !== undefined) {
      await closePage(door.page, options.report);
    }
  });

  const { journal, clients } = parts.use(openStorage(options.file));
  const wasm = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));
  const module = await WebAssembly.compile(await readFile(wasm));
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });

  parts.defer(() => sayGoodbye(sockets));

  const clock: Clock = {
    now: Date.now,
    sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
  };

  const rooms = openRooms({
    ...{ journal, clients, clock, newId: randomUUID, nextTurn, report: options.report },
    newMark: () => new Uint8Array(randomBytes(8)),
    openCore: () => openCore(module),
  });

  parts.defer(rooms.close);

  const runs = parts.use(
    openRuns({
      ...{ agents, canvases: options.canvases, personId: person.id, note: options.note },
      openTab: (canvas, sender) =>
        openInnerTab({
          ...{ clock, openCore: () => openCore(module) },
          join: (peer) => rooms.join(canvas, { ...peer, sender }),
          report: (error) => {
            options.report({ canvas, error });
          },
        }),
    }),
  );

  const byPath = new Map(
    agents.map((agent) => [`${agentsPath}/${encodeURIComponent(agent.name)}`, agent]),
  );

  function answer(request: IncomingMessage, response: ServerResponse): void {
    const agent = byPath.get(pathOf(request));

    if (request.method === "GET" && pathOf(request) === agentsPath) {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(
        JSON.stringify(
          agents.map((agent) => ({
            ...{ name: agent.name, task: agent.task, canvas: agent.canvas.name },
            isWorking: runs.isWorking(agent),
          })),
        ),
      );
    } else if (request.method !== "POST" || agent === undefined) {
      say(response, 404, "There is nothing here.");
    } else if (door.access?.isFromOurPage(request) !== true) {
      say(response, 403, "Only a page of this server can start an agent.");
    } else if (runs.start(agent)) {
      say(response, 202, `${agent.name} starts.`);
    } else {
      say(response, 409, `${agent.name} still works.`);
    }
  }

  const forPage = createServer();

  const server = createServer((request, response) => {
    if (door.access?.isForUs(request) !== true) {
      say(response, 403, "This server answers only to localhost.");
    } else if (isOurs(request)) {
      answer(request, response);
    } else if (door.page === undefined) {
      say(
        response,
        404,
        'The server runs, but it has no page. Give it one with the option "page".',
      );
    } else {
      door.page.middlewares(request, response);
    }
  });

  parts.defer(() => {
    server.closeAllConnections();
  });

  server.on("upgrade", (request, socket, head) => {
    const canvas = paths.get(request.url ?? "");

    socket.on("error", () => {
      socket.destroy();
    });

    const isWelcome = door.access?.isFromOurPage(request) === true;

    if (isWelcome && canvas !== undefined) {
      sockets.handleUpgrade(request, socket, head, (connection) => {
        seat(rooms, canvas, connection);
      });
    } else if (!isWelcome || isOurs(request) || !forPage.emit("upgrade", request, socket, head)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () => {
        socket.destroy();
      });
    }
  });

  if (options.page !== undefined) {
    door.page = await options.page(forPage);
  }

  const { port, close } = await listen(server, options.port);

  parts.defer(close);
  door.access = openAccess(port);

  const open = parts.move();

  return {
    url: `http://localhost:${port}`,
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
