import { EventEmitter } from "node:events";

import { decodeClientMessage, encodeServerMessage } from "@sanguine.build/proto/v1";
import { instance, is, tuple, unknown } from "valibot";
import { WebSocket } from "ws";

const which = 3;
const Message = tuple([instance(ArrayBuffer), unknown()]);
let moves = 0;

function dropped(socket: WebSocket, bytes: ArrayBuffer): boolean {
  const message = decodeClientMessage(new Uint8Array(bytes));

  if (!message.ok || message.value.kind.case !== "edit") {
    return false;
  }

  const { clientId, number, changes } = message.value.kind.value;

  if (changes[0]?.kind.case !== "setPoint") {
    return false;
  }

  moves += 1;

  if (moves !== which) {
    return false;
  }

  const outcome = { case: "saved", value: { position: 1 } } as const;

  const answer = encodeServerMessage({
    kind: { case: "answer", value: { clientId, editNumber: number, outcome } },
  });

  if (answer.ok) {
    socket.send(answer.bytes);
  }

  return answer.ok;
}

WebSocket.prototype.emit = function emitOrDrop(event: string | symbol, ...given: Array<unknown>) {
  return (
    (event === "message" && is(Message, given) && dropped(this, given[0])) ||
    EventEmitter.prototype.emit.call(this, event, ...given)
  );
};
