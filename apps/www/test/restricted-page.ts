import { openCanvas } from "@sanguine.build/client/browser";
import {
  decodeServerMessage,
  encodeClientMessage,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { pageBytes, protocol } from "@sanguine.build/proto/protocol";

import { Drawing, Stroke } from "../worker/drawing.ts";

async function getPass(): Promise<string | null> {
  const answer = await fetch("/profile/pass", { method: "POST", redirect: "error" });

  if (answer.status === 403) {
    return null;
  }

  if (!answer.ok) {
    throw new Error(`no pass: ${answer.status}`);
  }

  return answer.text();
}

function knock(pass: string, forMs: number): Promise<ReadonlyArray<ServerMessageKind["case"]>> {
  const socket = new WebSocket("/sanguine/canvas/drawing");
  const heard: Array<ServerMessageKind["case"]> = [];
  const over = Promise.withResolvers<typeof heard>();

  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: {
        ...{ protocol, clientId: "", historyId: "", position: 0, pass },
        page: crypto.getRandomValues(new Uint8Array(pageBytes)),
      },
    },
  });

  socket.binaryType = "arraybuffer";
  socket.addEventListener("open", () => {
    if (hello.ok) {
      socket.send(new Uint8Array(hello.bytes));
    }
  });
  socket.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer>) => {
    const message = decodeServerMessage(new Uint8Array(data));

    heard.push(message.ok ? message.value.kind.case : "unknown");
  });
  socket.addEventListener("close", () => {
    over.resolve(heard);
  });
  setTimeout(() => {
    over.reject(new Error(`still open after ${heard.join(", ")}`));
    socket.close();
  }, forMs);

  return over.promise;
}

async function open() {
  const canvas = await openCanvas(Drawing, { coreUrl: "/core.wasm", getPass });

  await canvas.loaded;

  return {
    you: () => canvas.you()?.id,
    marks: () => canvas.list(Stroke).map(({ ink }) => ink),
    state: () => canvas.saveState(),
    rewrite: async (from: string, to: string) => {
      const node = canvas.list(Stroke).find(({ ink }) => ink === from);

      return node && (await canvas.edit(Stroke.update(node, { ink: to }))).status;
    },
    save: async (ink: string) => (await canvas.edit(Stroke.create({ ink }))).status,
  };
}

const restricted = { getPass, knock, open };

export type Restricted = typeof restricted & { canvas?: Awaited<ReturnType<typeof open>> };

Object.assign(globalThis, { restricted });
