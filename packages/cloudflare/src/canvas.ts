import { createHash } from "node:crypto";

import { openCore } from "@sanguine.build/core";
import module from "@sanguine.build/core/core.wasm";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { isFull, openSpace } from "@sanguine.build/journal/full";
import { objectSpace } from "@sanguine.build/journal/inside";
import { openObjectClients, openObjectJournal } from "@sanguine.build/journal/object";
import { type Clock, openRooms, type Passes, type Rooms, smallHost } from "@sanguine.build/room";
import { type AnyAgent, openInnerTab, openRuns, type Runs } from "@sanguine.build/server/agents";
import { instance, is, parse } from "valibot";

import { checkElsewhere } from "./checks.ts";
import { keepWithObject } from "./claims.ts";
import { type Intents, openIntents } from "./intents.ts";
import { type ObjectNamespace, type ObjectState, openSocket } from "./platform.ts";
import { openQuestions } from "./questions.ts";
import {
  type AgentState,
  type Asked,
  AskedEnd,
  AskedObjects,
  backendPaths,
  readAsked,
} from "./asked.ts";
import { eraseObjects } from "./erase.ts";
import { type Hidden, openHidden } from "./hidden.ts";

type ObjectEnv = { readonly CHECKER: ObjectNamespace };

type Parts<Env> = {
  readonly canvases: ReadonlyArray<AnyCanvas>;
  readonly agents: ReadonlyArray<AnyAgent>;
  readonly objectBytes: number | undefined;
  readonly mostIntents?: number;
  readonly passes?: ((env: Env) => Passes) | undefined;
  readonly clock?: Clock;
};

const systemClock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) =>
    new Promise((resolve) => {
      if (stopped.aborted) {
        resolve();

        return;
      }

      const over = () => {
        clearTimeout(timer);
        stopped.removeEventListener("abort", over);
        resolve();
      };

      const timer = setTimeout(over, ms);

      stopped.addEventListener("abort", over);
    }),
};

const { windows, memory, longestLog, coreBytes } = smallHost;

const newId = () => crypto.randomUUID();

const objectIsFull =
  'The object is nearly full. Nothing is saved until there is space. Nothing that was saved is lost. If your plan gives an object more, set "objectBytes" higher and deploy again: on a paid plan, 10_000_000_000.';

const megabytes = (bytes: number): string => `${Math.floor(bytes / 1_000_000)} MB`;

const objectIsLow = (leftBytes: number, limitBytes: number): string =>
  `The object has only ${megabytes(leftBytes)} of ${megabytes(limitBytes)} left. Close to the end nothing is saved until there is space. If your plan gives an object more, set "objectBytes" higher and deploy again: on a paid plan, 10_000_000_000.`;

const hasSpaceAgain = "There is space again. Saving goes on.";

function report(canvas: string, error: Error): void {
  // oxlint-disable-next-line no-console -- The logs of the Worker are where its operator looks.
  console.error(`The canvas "${canvas}":`, error);
}

function note(line: string): void {
  // oxlint-disable-next-line no-console -- The logs of the Worker are where its operator looks.
  console.log(line);
}

/**
 * Gives a page its place in a room, or tells it why it gets none. A handler that throws ends the
 * object. Cloudflare would leave it open, with a room that did only half of something.
 */
export function seat(
  rooms: Pick<Rooms, "join">,
  end: ObjectState["abort"],
  { canvas, person }: Asked,
): Response {
  const { answer, socket } = openSocket();
  const answerText = openQuestions(socket);

  const listen = <Kind extends keyof WebSocketEventMap>(
    kind: Kind,
    hear: (event: WebSocketEventMap[Kind]) => void,
  ): void => {
    socket.addEventListener(kind, (event) => {
      try {
        hear(event);
      } catch (error) {
        report(canvas, new Error("a handler broke, so this object ends", { cause: error }));
        end("a handler broke");
      }
    });
  };

  socket.accept();

  const { receive, leave } = rooms.join(canvas, {
    ...(person === undefined ? null : { sender: { id: person } }),
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(new Uint8Array(message));
      }
    },
    close: () => {
      socket.close();
    },
  });

  socket.binaryType = "arraybuffer";
  listen("message", ({ data }) => {
    if (is(instance(ArrayBuffer), data)) {
      receive(new Uint8Array(data));

      return;
    }

    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    const problem = answerText(String(data));

    if (problem !== undefined) {
      leave();
      socket.close(1008, problem);
    }
  });
  listen("close", () => {
    leave();
    socket.close();
  });
  listen("error", leave);

  return answer;
}

/** A class whose own fields stay out of the types of an app. */
export type CanvasClass<Env extends ObjectEnv = ObjectEnv> = new (
  state: ObjectState,
  env: Env,
) => {
  readonly fetch: (request: Request) => Promise<Response>;
};

/** The same, for a host in this repository that asks what became of the edits of its agents. */
export type IntentCanvasClass<Env extends ObjectEnv = ObjectEnv> = new (
  ...given: ConstructorParameters<CanvasClass<Env>>
) => InstanceType<CanvasClass> & {
  readonly intents: Intents | undefined;
};

/** Makes the class of the Durable Object. Each canvas has one, and its agents work in it. */
export function canvasClass<Env extends ObjectEnv = ObjectEnv>(
  parts: Parts<Env>,
): IntentCanvasClass<Env> {
  const { canvases, objectBytes, mostIntents, passes, clock = systemClock } = parts;

  if (mostIntents !== undefined && (!Number.isSafeInteger(mostIntents) || mostIntents < 1)) {
    throw new RangeError(`"mostIntents" must be a whole number from 1 on, and not ${mostIntents}`);
  }

  return class Canvas {
    declare readonly intents: Intents | undefined;
    readonly #agents: ReadonlyArray<AnyAgent>;
    readonly #rooms: Rooms;
    readonly #hidden: Hidden;
    readonly #storage: ObjectState["storage"];
    readonly #runs: Runs;
    readonly #end: ObjectState["abort"];

    constructor(state: ObjectState, env: Env) {
      const { storage } = state;

      const limitBytes = objectBytes ?? objectSpace.usualBytes;

      const space = openSpace({
        steady: clock.now,
        began: (canvas) => {
          report(canvas, new Error(objectIsFull));
        },
        ended: () => {
          note(hasSpaceAgain);
        },
        low: {
          ask: () => ({
            leftBytes: limitBytes - storage.sql.databaseSize,
            below: Math.max(limitBytes / 10, objectSpace.leastReserveBytes * 1.5),
          }),
          tell: (leftBytes) => {
            note(objectIsLow(leftBytes, limitBytes));
          },
        },
      });

      const journal = space.watch(openObjectJournal(storage, newId, objectBytes));

      const tell = (canvas: string, error: Error): void => {
        if (isFull(error)) {
          space.hearFull(canvas);
        } else {
          report(canvas, error);
        }
      };

      const watching =
        mostIntents === undefined
          ? undefined
          : openIntents({ storage, journal, most: mostIntents });

      const claims = keepWithObject({ journal, storage, now: clock.now, newId });
      const agents = watching ? parts.agents.map(watching.watchAgent) : parts.agents;

      if (watching) {
        this.intents = watching.intents;
      }

      this.#agents = agents;

      const hidden = openHidden(storage);

      const rooms = openRooms({
        hidden: hidden.ids,
        claims: watching?.watchClaims(claims) ?? claims,
        journal: watching?.watchJournal(journal) ?? journal,
        ...{ windows, memory, longestLog, note, passes: passes?.(env) },
        grantsHolds: true,
        keepsUnused: true,
        clients: openObjectClients(storage, objectBytes),
        clock,
        newId,
        newMark: () => crypto.getRandomValues(new Uint8Array(8)),
        digest: (content) => new Uint8Array(createHash("sha256").update(content).digest()),
        nextTurn: () =>
          new Promise((resolve) => {
            setTimeout(resolve, 0);
          }),
        openCore: () => openCore(module, coreBytes),
        snapshots: {
          journal,
          check: (...asked) =>
            checkElsewhere({
              ...{ storage, journal, now: clock.now, sleep: clock.sleep },
              checkers: env.CHECKER,
            })(...asked),
        },
        report: ({ canvas, error }) => {
          tell(canvas, error);
        },
      });

      this.#rooms = rooms;
      this.#hidden = hidden;
      this.#storage = storage;
      this.#end = (reason) => {
        state.abort(reason);
      };

      this.#runs = openRuns({
        ...{ agents, canvases, note },
        openTab: (canvas, sender) => {
          const tab = openInnerTab({
            ...{ clock, openCore: () => openCore(module) },
            join: (peer) => rooms.join(canvas, { ...peer, sender }),
            report: (error) => {
              tell(canvas, error);
            },
          });

          const run = { canvas, agent: sender.id, person: sender.agent?.personId ?? "" };

          return watching?.watchTab(run, tab) ?? tab;
        },
      });
    }

    async #erase(canvas: string, ids: ReadonlyArray<string>): Promise<Response> {
      if (mostIntents !== undefined) {
        return new Response("The edits of agents are kept apart, so nothing is erased.", {
          status: 409,
        });
      }

      try {
        await eraseObjects(
          { storage: this.#storage, rooms: this.#rooms, longest: longestLog },
          canvas,
          new Set(ids),
        );
      } catch (error) {
        return new Response(String(error), { status: 409 });
      }

      return new Response(null, { status: 204 });
    }

    async #endAccess(canvas: string, request: Request): Promise<Response> {
      const { requestId, ...asked } = parse(AskedEnd, await request.json());

      try {
        return Response.json(
          await this.#rooms.endAccess(canvas, { ...asked, requestId: new Uint8Array(requestId) }),
        );
      } catch (error) {
        if (Error.isError(error) && error.name === "RequestConflict") {
          return new Response(error.message, { status: 409 });
        }

        throw error;
      }
    }

    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      const asked = readAsked(request.url);

      if (pathname === backendPaths.erase) {
        return this.#erase(asked.canvas, parse(AskedObjects, await request.json()));
      }

      if (pathname === backendPaths.hide) {
        await this.#hidden.become(parse(AskedObjects, await request.json()));
        await this.#rooms.reopen(asked.canvas);

        return new Response(null, { status: 204 });
      }

      if (pathname === backendPaths.reached) {
        return Response.json(await this.#rooms.reached(asked.canvas));
      }

      if (pathname === backendPaths.endAccess) {
        return this.#endAccess(asked.canvas, request);
      }

      if ((asked.person === undefined) !== (passes !== undefined)) {
        return new Response(
          "Either the Worker says who asks, or the object checks passes. Never both, and never neither.",
          { status: 403 },
        );
      }

      if (asked.agent === undefined && request.headers.get("upgrade") === "websocket") {
        return seat(this.#rooms, this.#end, asked);
      }

      const ours = this.#agents.filter(({ canvas }) => canvas.name === asked.canvas);

      if (asked.agent === undefined) {
        const states: ReadonlyArray<AgentState> = ours.map((agent) => ({
          isWorking: this.#runs.isWorking(agent),
          run: this.#runs.runOf(agent),
        }));

        return Response.json(states);
      }

      const agent = ours.find(({ name }) => name === asked.agent);

      return agent !== undefined &&
        asked.person !== undefined &&
        this.#runs.start(agent, asked.person)
        ? new Response(`${asked.agent} starts.\n`, { status: 202 })
        : new Response(`${asked.agent} still works.\n`, { status: 409 });
    }
  };
}
