import { WebSocket } from "ws";
import { once } from "node:events";
import { decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { expect } from "vite-plus/test";

export async function joinReply(url: URL, cookie: string, keep?: (socket: WebSocket) => void) {
  const socket = new WebSocket(new URL("/sanguine/canvas/drawing", url), {
    origin: url.origin,
    headers: { cookie },
  });

  try {
    const first: Promise<ReadonlyArray<unknown>> = once(socket, "message");

    const hello = encodeClientMessage({
      kind: {
        case: "hello",
        value: {
          protocol: 6,
          clientId: "",
          historyId: "",
          position: 0,
          pass: "",
          page: crypto.getRandomValues(new Uint8Array(16)),
        },
      },
      oldestOpenEdit: 1,
    });

    if (!hello.ok) {
      expect.fail("Cannot encode hello");
    }

    socket.once("open", () => socket.send(hello.bytes));
    const [bytes] = await first;

    if (!Buffer.isBuffer(bytes)) {
      expect.fail("Missing welcome");
    }

    const reply = decodeServerMessage(bytes);

    if (!reply.ok) {
      expect.fail("Missing room reply");
    }

    return reply.value.kind;
  } finally {
    if (keep) {
      keep(socket);
    } else {
      socket.close();
    }
  }
}

export async function admission(url: URL, path: string, cookie: string, origin?: string) {
  const socket = new WebSocket(new URL(path, url), {
    headers: { cookie, ...(origin && { origin }) },
  });

  const reply = Promise.withResolvers<number>();
  socket.once("unexpected-response", (_, response) => {
    response.resume();
    reply.resolve(response.statusCode ?? 0);
  });
  socket.once("open", () => {
    socket.close();
    reply.resolve(101);
  });
  socket.once("error", reply.reject);

  return reply.promise;
}
