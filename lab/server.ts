import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { checkSnapshot } from "@sanguine.build/checker";
import { openThread } from "@sanguine.build/checker/thread";
import { openCore } from "@sanguine.build/core";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { maxBytes } from "@sanguine.build/proto/v1";
import { type Clock, keepWithTimer, openRooms, type SnapshotHost } from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { WebSocketServer } from "ws";

import { openAgent } from "./agent.ts";
import { person, planner } from "./authors.ts";
import { agentPauseMs, agentWaitMs, poolTimes } from "./budget.ts";
import type { File } from "./bundle.ts";
import { openStorage, type Storage } from "./storage.ts";
import { watchFile, watchStorage } from "./watch.ts";

const host = "127.0.0.1";
const board = "board";

const places = new Map([
  ["/canvas", { canvas: "lab", sender: { id: process.env["SANGUINE_VISITOR"] ?? "visitor" } }],
  ["/board/canvas", { canvas: board, sender: person }],
]);

function setting(name: string): string {
  const value = process.env[name];

  if (value === undefined) {
    throw new Error(`${name} is missing. Start the lab with: pnpm lab`);
  }

  return value;
}

const checkout = setting("SANGUINE_CHECKOUT");
const port = Number(setting("SANGUINE_PORT"));
const newId = () => randomUUID();
const connectionString = process.env["SANGUINE_POSTGRES"];

if (connectionString === "") {
  throw new Error("SANGUINE_POSTGRES is empty. Give it the address of a database, or unset it");
}

const folder = setting("SANGUINE_STORAGE");

const isBare = process.env["SANGUINE_BARE"] === "on";

async function openPostgres(address: string): Promise<Storage> {
  const { default: pg } = await import("pg");
  const { openPostgresStorage } = await import("./postgres.ts");

  return openPostgresStorage(
    new pg.Pool({ connectionString: address, ...poolTimes }),
    newId,
    (problem) => {
      console.error(problem);
    },
  );
}

async function buildPages(): Promise<Map<string, File>> {
  const { bundlePages } = await import("./bundle.ts");

  return bundlePages();
}

const opened =
  connectionString === undefined
    ? openStorage(join(folder, "lab.db"), newId)
    : await openPostgres(connectionString);

const storage = isBare ? opened : watchStorage(join(folder, watchFile), opened);
const core = await readFile(join(import.meta.dirname, "../blood/dist/core.wasm"));
const module = await WebAssembly.compile(core);
const files = isBare ? new Map<string, File>() : await buildPages();
const origins = new Set([`http://${host}:${port}`, `http://localhost:${port}`]);

const clock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
};

const address = `http://${host}:${port}`;

const snapshots: SnapshotHost = {
  journal: storage.journal,
  check: (from, name, stopped) =>
    checkSnapshot({
      ...{ journal: storage.journal, place: from, name, stopped, sleep: clock.sleep },
      openCore: () => openThread(module),
    }),
};

const rooms = openRooms({
  grantsHolds: true,
  claims: keepWithTimer({
    ...{ journal: storage.journal, clock, steady: () => performance.now(), newId, address },
    mayLiveAt: (other) => other !== address,
  }),
  ...{ journal: storage.journal, clients: storage.clients, newId, nextTurn },
  newMark: () => new Uint8Array(randomBytes(8)),
  digest: (content) => new Uint8Array(createHash("sha256").update(content).digest()),
  openCore: () => openCore(module),
  ...(process.env["SANGUINE_SNAPSHOTS"] !== "off" && { snapshots }),
  clock,
  report: (problem) => {
    console.error(problem);
  },
});

const agent = openAgent({
  join: (peer) => rooms.join(board, { sender: planner, ...peer }),
  openCore: () => openCore(module),
  clock,
  pauseMs: Number(process.env["SANGUINE_AGENT_PAUSE_MS"] ?? agentPauseMs),
  waitMs: Number(process.env["SANGUINE_AGENT_WAIT_MS"] ?? agentWaitMs),
  report: (problem) => {
    console.error(problem);
  },
});

const isOurs = ({ headers }: IncomingMessage): boolean => origins.has(headers.origin ?? "");

async function askAgent(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST" || !isOurs(request)) {
    response.writeHead(403).end();

    return;
  }

  const answer = agent.ask();

  if (answer === undefined) {
    response.writeHead(409).end();

    return;
  }

  const moved = await answer;

  if (moved === "failed") {
    response.writeHead(500).end();
  } else if (moved === "restored") {
    response.writeHead(204).end();
  } else {
    response.end(String(moved));
  }
}

const server = createServer((request, response) => {
  const { url = "" } = request;
  const file = files.get(url);

  if (url === "/health") {
    response.end(checkout);
  } else if (url === "/board/agent") {
    void askAgent(request, response);
  } else if (file === undefined) {
    response.writeHead(404).end();
  } else {
    response.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
    response.end(file.body);
  }
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });

server.on("upgrade", (request, socket, head) => {
  const place = places.get(request.url ?? "");

  if (place === undefined || !isOurs(request)) {
    socket.destroy();

    return;
  }

  sockets.handleUpgrade(request, socket, head, (connection) => {
    const seat = rooms.join(place.canvas, {
      sender: place.sender,
      send: (message) => {
        connection.send(message);
      },
      close: () => {
        connection.close();
      },
    });

    connection.binaryType = "arraybuffer";
    connection.on("message", (message, isBinary) => {
      if (!isBinary && String(message) === quietQuestion) {
        connection.send(quietAnswer);

        return;
      }

      if (!isBinary) {
        connection.close();

        return;
      }

      seat.receive(new Uint8Array(parse(instance(ArrayBuffer), message)));
    });
    connection.on("close", seat.leave);
    connection.on("error", seat.leave);
  });
});

server.listen(port, host);

async function stop(): Promise<void> {
  agent.close();
  await rooms.stop();
  server.close();
  server.closeAllConnections();

  for (const connection of sockets.clients) {
    connection.terminate();
  }

  storage.close();
  process.stdin.destroy();
}

let stopping: Promise<void> | undefined;

const stopOnce = (): void => {
  stopping ??= stop();
};

process.once("SIGTERM", stopOnce).once("SIGINT", stopOnce);

process.stdin.resume().once("end", stopOnce);
