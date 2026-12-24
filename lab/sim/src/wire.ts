import { once } from "node:events";
import { createServer } from "node:net";

import { instance, number, object, parse } from "valibot";
import { WebSocket, WebSocketServer } from "ws";

export type End = "tab" | "server";

/** Carries bytes between two ends. When and whether they arrive is decided elsewhere. */
export type Wire = {
  readonly opened: Promise<void>;
  /** Gives the bytes as the other end gets them. */
  readonly carry: (from: End, bytes: Uint8Array) => Promise<Uint8Array>;
  /** Resolves when both ends know that it is closed. */
  readonly close: (by: End) => Promise<void>;
};

export type Wires = {
  readonly connect: () => Wire;
  /** Knocks where everybody is turned away. */
  readonly knock: () => Promise<void>;
  readonly close: () => Promise<void>;
};

export const memoryWires = (): Wires => ({
  connect: () => ({
    opened: Promise.resolve(),
    carry: async (_, bytes) => bytes.slice(),
    close: async () => {},
  }),
  knock: async () => {},
  close: async () => {},
});

function inbox(socket: WebSocket) {
  const waiting: Array<(bytes: Uint8Array) => void> = [];

  socket.binaryType = "arraybuffer";
  socket.on("message", (data) => {
    const next = waiting.shift();

    if (next === undefined) {
      throw new Error("a real socket gave a message that nobody sent");
    }

    next(new Uint8Array(parse(instance(ArrayBuffer), data)));
  });

  return () =>
    new Promise<Uint8Array>((resolve) => {
      waiting.push(resolve);
    });
}

const portOf = (from: Pick<WebSocketServer, "address">): number =>
  parse(object({ port: number() }), from.address()).port;

/** A real WebSocket over loopback for each connection. */
export async function socketWires(): Promise<Wires> {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });

  const closed = createServer((socket) => {
    socket.destroy();
  }).listen(0, "127.0.0.1");

  await Promise.all([once(server, "listening"), once(closed, "listening")]);

  return {
    connect: () => {
      const accepted = once(server, "connection");
      const tab = new WebSocket(`ws://127.0.0.1:${portOf(server)}`);
      const atTab = inbox(tab);

      const ends = Promise.all([accepted, once(tab, "open")]).then(([[socket]]) => {
        const other = parse(instance(WebSocket), socket);

        return { tab, server: other, atTab, atServer: inbox(other) };
      });

      return {
        opened: ends.then(() => {}),
        carry: async (from, bytes) => {
          const { server: other, atServer } = await ends;
          const arrival = from === "tab" ? atServer() : atTab();

          (from === "tab" ? tab : other).send(bytes);

          return arrival;
        },
        close: async (by) => {
          const { server: other } = await ends;

          const both = [tab, other].flatMap((socket) =>
            socket.readyState === WebSocket.CLOSED ? [] : [once(socket, "close")],
          );

          (by === "tab" ? tab : other).close();
          await Promise.all(both);
        },
      };
    },
    knock: async () => {
      const socket = new WebSocket(`ws://127.0.0.1:${portOf(closed)}`);

      const isOpen = await new Promise((resolve) => {
        socket.on("error", () => {});
        socket.on("open", () => {
          resolve(true);
        });
        socket.on("close", () => {
          resolve(false);
        });
      });

      if (isOpen === true) {
        throw new Error("a socket opened where everybody is turned away");
      }
    },
    close: async () => {
      for (const socket of server.clients) {
        socket.terminate();
      }

      server.close();
      closed.close();
      await Promise.all([once(server, "close"), once(closed, "close")]);
    },
  };
}
