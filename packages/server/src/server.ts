import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from "node:http";
import { hostname } from "node:os";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { checkSnapshot } from "@sanguine.build/checker";
import { openThread } from "@sanguine.build/checker/thread";
import { openCore } from "@sanguine.build/core";
import { openOn } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";
import { maxBytes } from "@sanguine.build/proto/v1";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import {
  type Clock,
  keepWithTimer,
  openRooms,
  type Problem,
  type Rooms,
  type Stranger,
} from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { type WebSocket, WebSocketServer } from "ws";

import { type Access, openLocalAccess } from "./access.ts";
import { goodbyeMs, lowBelow, lowDisk, mostUnreadBytes, pageMs } from "./budget.ts";
import { newCopies } from "./copies.ts";
import { listen } from "./listen.ts";
import { checkNames } from "./names.ts";
import { answerCall } from "./outside/door.ts";
import { openOutsideRuns } from "./outside/work.ts";
import { openPackedCore } from "./packed-core.ts";
import { openPasses } from "./passes.ts";
import { Refusal } from "./refusal.ts";
import { type AnyAgent, openRuns } from "./runs.ts";
import { isFull, openSpace } from "@sanguine.build/journal/full";
import { openStorage, type Place } from "./storage.ts";
import { openInnerTab } from "./tab.ts";
import { diskIsFull, diskIsLow, hasSpaceAgain } from "./words.ts";

/** The name is the author of everything that this person changes. It protects nothing. */
export type Person = { readonly name: string };

/** What answers for the page. The dev server of Vite fits as it is. */
export type Page = {
  readonly middlewares: RequestListener;
  readonly close: () => Promise<void>;
};

export type Options = Place & {
  /** The id of each canvas is the name of its definition. */
  readonly canvases: readonly [AnyCanvas, ...ReadonlyArray<AnyCanvas>];
  /** Each begins only when a person asks for it on the page, and works in this process. */
  readonly agents?: ReadonlyArray<AnyAgent>;
  /**
   * Gets every request that does not begin with `/sanguine/`. The server that it is given opens no
   * port. It is there for the event `upgrade`, so the page needs no port of its own for a WebSocket.
   */
  readonly page?: (server: Server) => Promise<Page>;
  /** Each has a port of their own. One person with the name `you` when it is missing. */
  readonly people?: readonly [Person, ...ReadonlyArray<Person>];
  /** Of the first person. The others get the ports after it, or any free ones when it is 0. */
  readonly port: number;
  /** Hears what fails while the server runs. An `Error` alone belongs to no canvas. */
  readonly report: (problem: Problem | Error) => void;
  /** Hears what the agents do, in lines for the person. */
  readonly note: (line: string) => void;
};

export type LocalServer = AsyncDisposable & {
  /** Where the first person works. */
  readonly url: string;
  readonly people: ReadonlyArray<Person & { readonly url: string }>;
};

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

function seat(
  rooms: Rooms,
  canvas: string,
  getPass: Stranger["getPass"],
  connection: WebSocket,
): void {
  const { receive, leave } = rooms.join(canvas, {
    getPass,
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
    } else if (String(message) === quietQuestion) {
      if (connection.bufferedAmount <= mostUnreadBytes) {
        connection.send(quietAnswer);
      }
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

/** The ports open last, so nobody comes in before everything is ready. */
export async function openLocalServer(options: Options): Promise<LocalServer> {
  const paths = nameCanvases(options.canvases);
  const { agents = [], people = [{ name: "you" }] } = options;
  const shown: { page?: Page } = {};

  if (people.length === 0) {
    throw new Refusal('"people" is empty. Name at least one person, or leave it out.');
  }

  checkNames(
    people.map(({ name }) => name),
    "a person",
    "people",
  );

  await using parts = new AsyncDisposableStack();

  parts.defer(async () => {
    if (shown.page !== undefined) {
      await closePage(shown.page, options.report);
    }
  });

  const storage = parts.use(await openStorage(options, options.report));
  const { clients, isAlone } = storage;

  const space = openSpace({
    steady: () => performance.now(),
    began: () => {
      options.report(new Error(diskIsFull));
    },
    ended: () => {
      options.note(hasSpaceAgain);
    },
    low: {
      ask: () => {
        const { sizeBytes, freeBytes } = storage.askDisk();

        return { leftBytes: freeBytes, below: lowBelow(sizeBytes) };
      },
      tell: (leftBytes) => {
        options.report(new Error(diskIsLow(leftBytes)));
      },
    },
  });

  const looking = setInterval(space.look, lowDisk.everyMs);

  parts.defer(() => {
    clearInterval(looking);
  });
  space.look();

  const journal = space.watch(storage.journal);

  const report = (problem: Problem): void => {
    if (isFull(problem.error)) {
      space.hearFull(problem.canvas);
    } else {
      options.report(problem);
    }
  };

  const wasm = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));
  const module = await WebAssembly.compile(await readFile(wasm));
  const packedCore = openPackedCore(wasm);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });

  parts.defer(() => sayGoodbye(sockets));

  const clock: Clock = {
    now: Date.now,
    sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
  };

  const claims = keepWithTimer({
    ...{ journal, clock, steady: () => performance.now(), newId: randomUUID },
    address: `${hostname()}, process ${process.pid}`,
    mayLiveAt: () => !isAlone,
  });

  const { passes, passFor } = openPasses(clock.now);

  const rooms = openRooms({
    ...{ claims, passes },
    grantsHolds: true,
    ...{ journal, clients, clock, newId: randomUUID, nextTurn, report },
    newMark: () => new Uint8Array(randomBytes(8)),
    digest: (content) => new Uint8Array(createHash("sha256").update(content).digest()),
    openCore: () => openCore(module),
    snapshots: {
      journal,
      check: (place, name, stopped) =>
        checkSnapshot({
          ...{ journal, place, name, stopped, sleep: clock.sleep },
          openCore: () => openThread(module),
        }),
    },
  });

  parts.defer(rooms.stop);

  const copiesOf = newCopies();

  const openTab = (canvas: string, sender: Sender) =>
    openInnerTab({
      ...{ clock, openCore: () => openCore(module) },
      join: (peer) => rooms.join(canvas, { ...peer, getPass: passFor(canvas, sender) }),
      report: (error) => {
        report({ canvas, error });
      },
    });

  const runs = parts.use(
    openRuns({ agents, canvases: options.canvases, note: options.note, openTab, copiesOf }),
  );

  const outsideRuns = parts.use(
    openOutsideRuns({
      ...{ note: options.note, report: options.report },
      openCanvas: (canvas, sender) =>
        openOn(canvas, canvas.name, {
          ...openTab(canvas.name, sender),
          copies: copiesOf(canvas),
        }),
    }),
  );

  const byPath = new Map(
    agents.map((agent) => [`${agentsPath}/${encodeURIComponent(agent.name)}`, agent]),
  );

  const forPage = createServer();

  function answerPage(page: Page, request: IncomingMessage, response: ServerResponse): void {
    const coding = packedCore.codingFor(request);

    if (coding === undefined) {
      page.middlewares(request, response);

      return;
    }

    packedCore.send(request, response, coding).catch((cause: unknown) => {
      options.report(new Error("core.wasm goes to the page without compression", { cause }));
      page.middlewares(request, response);
    });
  }

  function openDoor(person: Person) {
    const door: { access?: Access } = {};

    const mayCall = (request: IncomingMessage): boolean =>
      request.headers.origin === undefined || door.access?.isFromOurPage(request) === true;

    function answerTool(request: IncomingMessage, response: ServerResponse): boolean {
      const [, path = "", tool = ""] = /^(.+)\/tools\/([^/]*)$/u.exec(pathOf(request)) ?? [];
      const canvas = options.canvases.find(({ name }) => name === paths.get(path));

      if (canvas === undefined) {
        return false;
      }

      if (mayCall(request)) {
        answerCall(
          { runs: outsideRuns, canvas, person: person.name },
          tool,
          request,
          response,
        ).catch((error: unknown) => {
          options.report(new Error(`a call of ${tool} failed`, { cause: error }));

          if (response.headersSent) {
            response.destroy();
          } else {
            say(
              response,
              500,
              "The server could not answer this call. Tell the person you work for.",
            );
          }
        });
      } else {
        say(response, 403, "Another site cannot call this.");
      }

      return true;
    }

    function answer(request: IncomingMessage, response: ServerResponse): void {
      const agent = byPath.get(pathOf(request));

      if (request.method === "GET" && pathOf(request) === agentsPath) {
        response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        response.end(
          JSON.stringify(
            agents.map((agent) => ({
              ...{ name: agent.name, task: agent.task, canvas: agent.canvas.name },
              ...{ isWorking: runs.isWorking(agent), run: runs.runOf(agent) },
            })),
          ),
        );
      } else if (request.method !== "POST" || agent === undefined) {
        say(response, 404, "There is nothing here.");
      } else if (door.access?.isFromOurPage(request) !== true) {
        say(response, 403, "Only a page of this server can start an agent.");
      } else if (runs.start(agent, person.name)) {
        say(response, 202, `${agent.name} starts.`);
      } else {
        say(response, 409, `${agent.name} still works.`);
      }
    }

    const server = createServer((request, response) => {
      if (door.access?.isForUs(request) !== true) {
        say(response, 403, "This server answers only to localhost.");
      } else if (isOurs(request)) {
        if (!answerTool(request, response)) {
          answer(request, response);
        }
      } else if (shown.page === undefined) {
        say(
          response,
          404,
          'The server runs, but it has no page. Give it one with the option "page".',
        );
      } else {
        answerPage(shown.page, request, response);
      }
    });

    server.on("upgrade", (request, socket, head) => {
      const canvas = paths.get(request.url ?? "");

      socket.on("error", () => {
        socket.destroy();
      });

      const isWelcome = door.access?.isFromOurPage(request) === true;

      if (isWelcome && canvas !== undefined) {
        sockets.handleUpgrade(request, socket, head, (connection) => {
          seat(rooms, canvas, passFor(canvas, { id: person.name }), connection);
        });
      } else if (!isWelcome || isOurs(request) || !forPage.emit("upgrade", request, socket, head)) {
        socket.end(
          "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
          () => {
            socket.destroy();
          },
        );
      }
    });

    parts.defer(() => {
      server.closeAllConnections();
    });

    return {
      server,
      letIn: (port: number) => {
        door.access = openLocalAccess(port);

        return { name: person.name, url: `http://localhost:${port}` };
      },
    };
  }

  if (options.page !== undefined) {
    shown.page = await options.page(forPage);
  }

  async function openPort(person: Person, wanted: number) {
    const { server, letIn } = openDoor(person);
    const { port, close } = await listen(server, wanted);

    parts.defer(close);

    return () => letIn(port);
  }

  const [first, ...others] = people;
  const letFirstIn = await openPort(first, options.port);
  const letOthersIn: Array<typeof letFirstIn> = [];

  for (const [at, person] of others.entries()) {
    letOthersIn.push(await openPort(person, options.port === 0 ? 0 : options.port + 1 + at));
  }

  const place = letFirstIn();

  const open = parts.move();

  return {
    url: place.url,
    people: [place, ...letOthersIn.map((letIn) => letIn())],
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
