import {
  decodeServerMessage,
  encodeClientMessage,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { becomes, openWorld } from "./harness.ts";

test.for([
  [4, ReconnectReason.pageTooOld],
  [6, ReconnectReason.serverTooOld],
  [4_294_967_295, ReconnectReason.serverTooOld],
] as const)("a page of protocol %i hears who is too old", async ([protocol, reason]) => {
  const here = openWorld();
  const heard: Array<ServerMessageKind | "closed"> = [];

  const seat = here.rooms.join("canvas", {
    sender: { id: "ann" },
    send: (bytes) => {
      const message = decodeServerMessage(bytes);

      if (message.ok) {
        heard.push(message.value.kind);
      }
    },
    close: () => {
      heard.push("closed");
    },
  });

  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: { protocol, clientId: "", historyId: "", position: 0, page: new Uint8Array(16) },
    },
  });

  if (!hello.ok) {
    throw new Error("the schema refuses the hello");
  }

  seat.receive(hello.bytes);
  await becomes(() => heard.length, 2);
  expect(heard).toEqual([{ case: "reconnect", value: { reason } }, "closed"]);
  expect([...here.clients], "the clients that the server knows").toEqual([]);
});
