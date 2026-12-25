import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { openCore } from "@sanguine.build/core";
import { maxBytes } from "@sanguine.build/proto/v1";
import { openRooms } from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { WebSocketServer } from "ws";

import { bundlePage } from "./bundle.ts";
import { openStorage } from "./storage.ts";

const host = "127.0.0.1";
const canvas = "lab";

const author = { id: "visitor" };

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
const storage = openStorage(join(setting("SANGUINE_STORAGE"), "lab.db"), newId);
const core = await readFile(join(import.meta.dirname, "../blood/dist/core.wasm"));
const module = await WebAssembly.compile(core);
const files = (await bundlePage()).set("/core.wasm", { type: "application/wasm", body: core });
const origins = new Set([`http://${host}:${port}`, `http://localhost:${port}`]);

const rooms = openRooms({
  ...{ journal: storage.journal, clients: storage.clients, newId },
  openCore: () => openCore(module),
  clock: {
    now: Date.now,
    sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
  },
  report: (problem) => {
    console.error(problem);
  },
});

const server = createServer(({ url = "" }, response) => {
  const file = files.get(url);

  if (url === "/health") {
    response.end(checkout);
  } else if (file === undefined) {
    response.writeHead(404).end();
  } else {
    response.writeHead(200, { "content-type": file.type, "cache-control": "no-store" });
    response.end(file.body);
  }
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });

server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/canvas" || !origins.has(request.headers.origin ?? "")) {
    socket.destroy();

    return;
  }

  sockets.handleUpgrade(request, socket, head, (connection) => {
    const seat = rooms.join(canvas, {
      author,
      send: (message) => {
        connection.send(message);
      },
      close: () => {
        connection.close();
      },
    });

    connection.binaryType = "arraybuffer";
    connection.on("message", (message, isBinary) => {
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

function stop(): void {
  rooms.close();
  server.close();
  server.closeAllConnections();

  for (const connection of sockets.clients) {
    connection.terminate();
  }

  storage.close();
  process.stdin.destroy();
}

process.once("SIGTERM", stop);

process.stdin.resume().once("end", stop);
