import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { hostname } from "node:os";
import type { Duplex } from "node:stream";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { checkSnapshot } from "@sanguine.build/checker";
import { openThread } from "@sanguine.build/checker/thread";
import { openCore } from "@sanguine.build/core";
import type { Journal, Snapshots } from "@sanguine.build/journal";
import { isFull, openSpace } from "@sanguine.build/journal/full";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { maxBytes } from "@sanguine.build/proto/v1";
import {
  type Clock,
  type Host as RoomHost,
  keepWithTimer,
  openRooms,
  type Passes,
  type Problem,
  type Rooms,
  type Stranger,
} from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { type WebSocket, WebSocketServer } from "ws";

import { goodbyeMs, lowBelow, lowDisk, mostUnreadBytes } from "./budget.ts";
import { openStorage, type Place } from "./storage.ts";
import { diskIsFull, diskIsLow, hasSpaceAgain } from "./words.ts";

export const coreFile = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));

export type Ears = {
  /** Hears what fails while the server runs. An `Error` alone belongs to no canvas. */
  readonly report: (problem: Problem | Error) => void;
  /** Hears what is no problem, such as what the agents do, in lines for the person. */
  readonly note: (line: string) => void;
};

export type HostOptions = Place &
  Ears & {
    readonly forReaders?: RoomHost["forReaders"];
    readonly passes: Passes;
    readonly requireAgentApproval?: boolean;
  };

/** The canvases of a server, without a port and without a word on who comes in. */
export type Host = AsyncDisposable & {
  readonly rooms: Rooms;
  readonly history: Pick<Journal, "read"> & Pick<Snapshots, "listSnapshots" | "readPart">;
  readonly clock: Clock;
  /** Lets a WebSocket into a canvas. Without `getPass`, the page has to bring its pass. */
  readonly letIn: (
    canvas: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    getPass: Stranger["getPass"],
  ) => void;
  readonly module: WebAssembly.Module;
  readonly report: (problem: Problem) => void;
};

function seat(
  rooms: Rooms,
  canvas: string,
  connection: WebSocket,
  getPass: Stranger["getPass"],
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

export async function endsWithin(ms: number, work: Promise<unknown>): Promise<boolean> {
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

export async function openHost(options: HostOptions): Promise<Host> {
  await using parts = new AsyncDisposableStack();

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

  const module = await WebAssembly.compile(await readFile(coreFile));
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

  const rooms = openRooms({
    forReaders: options.forReaders,
    ...{ claims, passes: options.passes },
    requireAgentApproval: options.requireAgentApproval ?? false,
    grantsHolds: true,
    ...{ journal, clients, clock, newId: randomUUID, nextTurn, report, note: options.note },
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

  const open = parts.move();

  return {
    ...{ rooms, clock, module, report },
    history: {
      read: journal.read,
      listSnapshots: journal.listSnapshots,
      readPart: journal.readPart,
    },
    letIn: (canvas, request, socket, head, getPass) => {
      sockets.handleUpgrade(request, socket, head, (connection) => {
        seat(rooms, canvas, connection, getPass);
      });
    },
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
