import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from "node:http";

import { openCore } from "@sanguine.build/core";
import { openOn } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";

import { type Access, openLocalAccess } from "./access.ts";
import { pageMs } from "./budget.ts";
import { newCopies } from "./copies.ts";
import { coreFile, type Ears, endsWithin, openHost } from "./host.ts";
import { listen, turnAway } from "./listen.ts";
import { checkNames } from "./names.ts";
import { answerCall, answerList } from "./outside/door.ts";
import { openReviews, type ReviewCall } from "./outside/reviews.ts";
import { openOutsideRuns } from "./outside/work.ts";
import { openPackedCore } from "./packed-core.ts";
import { openPasses } from "./passes.ts";
import { Refusal } from "./refusal.ts";
import { type AnyAgent, openRuns } from "./runs.ts";
import type { Place } from "./storage.ts";
import { openInnerTab } from "./tab.ts";

/** The name is the author of everything that this person changes. It protects nothing. */
export type Person = { readonly name: string };

/** What answers for the page. The dev server of Vite fits as it is. */
export type Page = {
  readonly middlewares: RequestListener;
  readonly close: () => Promise<void>;
};

export type Options = Place &
  Ears & {
    /** The id of each canvas is the name of its definition. */
    readonly canvases: readonly [AnyCanvas, ...ReadonlyArray<AnyCanvas>];
    /** Each begins only when a person asks for it on the page, and works in this process. */
    readonly agents?: ReadonlyArray<AnyAgent>;
    /** Refuse direct agent changes on every canvas served here. */
    readonly requireAgentApproval?: boolean;
    /**
     * Gets every request that does not begin with `/sanguine/`. The server that it is given opens no
     * port. It is there for the event `upgrade`, so the page needs no port of its own for a WebSocket.
     */
    readonly page?: (server: Server) => Promise<Page>;
    /** Each has a port of their own. One person with the name `you` when it is missing. */
    readonly people?: readonly [Person, ...ReadonlyArray<Person>];
    /** Of the first person. The others get the ports after it, or any free ones when it is 0. */
    readonly port: number;
  };

export type LocalServer = AsyncDisposable & {
  /** A trusted host acts for a configured person. Decisions never apply edits. */
  readonly review: ReviewCall;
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

async function closePage(page: Page, report: Options["report"]): Promise<void> {
  try {
    if (!(await endsWithin(pageMs, page.close()))) {
      report(new Error(`the page did not close within ${pageMs / 1000} seconds`));
    }
  } catch (error) {
    report(new Error("the page did not close", { cause: error }));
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

  const signer = openPasses(Date.now);
  const { passes, passFor } = signer;
  const host = parts.use(await openHost({ ...options, passes }));
  const { rooms, clock, module } = host;
  const packedCore = openPackedCore(coreFile);

  const copiesOf = newCopies();

  const openTab = (canvas: string, sender: Sender) =>
    openInnerTab({
      ...{ clock, openCore: () => openCore(module) },
      join: (peer) => rooms.join(canvas, { ...peer, getPass: passFor(canvas, sender) }),
      report: (error) => {
        host.report({ canvas, error });
      },
    });

  const runs = parts.use(
    openRuns({ agents, canvases: options.canvases, note: options.note, openTab, copiesOf }),
  );

  const openCanvas = (canvas: AnyCanvas, sender: Sender) =>
    openOn(canvas, canvas.name, {
      ...openTab(canvas.name, sender),
      copies: copiesOf(canvas),
    });

  const { review, visit } = openReviews(
    rooms,
    signer,
    options.requireAgentApproval ?? false,
    options.canvases,
    people,
    openCanvas,
  );

  const outsideRuns = parts.use(
    openOutsideRuns({
      ...{ note: options.note, report: options.report },
      openCanvas,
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
      const [, path = "", tool] = /^(.+)\/tools(?:\/([^/]*))?$/u.exec(pathOf(request)) ?? [];
      const canvas = options.canvases.find(({ name }) => name === paths.get(path));

      if (canvas === undefined) {
        return false;
      }

      if (mayCall(request)) {
        if (tool === undefined) {
          answerList(request, response);
        } else {
          answerCall(
            { runs: outsideRuns, canvas, person: person.name, visit },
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
        }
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
        host.letIn(canvas, request, socket, head, passFor(canvas, { id: person.name }));
      } else if (!isWelcome || isOurs(request) || !forPage.emit("upgrade", request, socket, head)) {
        turnAway(socket, "403 Forbidden");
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
    review,
    url: place.url,
    people: [place, ...letOthersIn.map((letIn) => letIn())],
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
