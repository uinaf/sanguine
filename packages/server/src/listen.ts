import type { Server } from "node:http";
import { createServer, type Server as Gate } from "node:net";
import type { Duplex } from "node:stream";

import { is, number, object, picklist, string } from "valibot";

import { Refusal } from "./refusal.ts";

const Failure = object({ code: string() });
const NoSuchAddress = object({ code: picklist(["EADDRNOTAVAIL", "EAFNOSUPPORT"]) });
const Address = object({ port: number() });

async function open(gate: Gate, port: number, address: string): Promise<void> {
  const opened = Promise.withResolvers<void>();

  gate.once("error", opened.reject);

  try {
    gate.listen(port, address, opened.resolve);
    await opened.promise;
  } catch (error) {
    const code = is(Failure, error) ? error.code : undefined;

    if (code === "EADDRINUSE") {
      throw new Refusal(
        `Port ${port} is taken on ${address}. Stop the other program, or choose another port with the option "port".`,
        { cause: error },
      );
    }

    if (code === "ERR_SOCKET_BAD_PORT") {
      throw new Refusal(`There is no port ${port}. Choose one from 1 to 65535.`, { cause: error });
    }

    if (code === "EACCES") {
      throw new Refusal(
        `This user may not open port ${port}. Choose one above 1023 with the option "port".`,
        { cause: error },
      );
    }

    throw error;
  } finally {
    gate.off("error", opened.reject);
  }
}

/** Answers somebody who wants a WebSocket and does not get one. */
export function turnAway(socket: Duplex, status: "403 Forbidden" | "404 Not Found"): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => {
    socket.destroy();
  });
}

/**
 * Opens the port on both addresses that "localhost" can mean, so the page of another program never
 * answers in our place. A computer without IPv6 has only the first one.
 */
export async function listen(
  server: Server,
  port: number,
): Promise<{ readonly port: number; readonly close: () => void }> {
  const second = createServer((socket) => {
    server.emit("connection", socket);
  });

  const close = () => {
    server.close();
    second.close();
  };

  await open(server, port, "127.0.0.1");

  const address = server.address();

  if (!is(Address, address)) {
    throw new Error("the server has no port");
  }

  try {
    await open(second, address.port, "::1");
  } catch (error) {
    if (!is(NoSuchAddress, error)) {
      close();
      throw error;
    }
  }

  return { port: address.port, close };
}
