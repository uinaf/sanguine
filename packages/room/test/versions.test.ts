import {
  decodeServerMessage,
  encodeClientMessage,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { eventually, openWorld } from "./harness.ts";

test.for([
  [5, 0, ReconnectReason.pageTooOld],
  [6, 16, ReconnectReason.pageTooOld],
  [7, 0, undefined],
  [7, 15, undefined],
  [8, 16, ReconnectReason.serverTooOld],
  [4_294_967_295, 0, ReconnectReason.serverTooOld],
] as const)(
  "a page of protocol %i that names itself with %i bytes hears who is too old",
  async ([protocol, bytes, reason]) => {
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
        value: {
          protocol,
          clientId: "",
          historyId: "",
          position: 0,
          pass: "",
          page: new Uint8Array(bytes),
        },
      },
    });

    if (!hello.ok) {
      throw new Error("the schema refuses the hello");
    }

    seat.receive(hello.bytes);
    await eventually("the end", () => heard.includes("closed"));
    expect(heard).toEqual([
      ...(reason === undefined ? [] : [{ case: "reconnect", value: { reason } }]),
      "closed",
    ]);
    expect([...here.clients], "the clients that the server knows").toEqual([]);
  },
);
