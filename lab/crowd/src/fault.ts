import { EventEmitter } from "node:events";

import {
  type AnswerOutcome,
  decodeClientMessage,
  encodeServerMessage,
  RefusalReason,
} from "@sanguine.build/proto/v1";
import { instance, is, tuple, unknown } from "valibot";
import { WebSocket } from "ws";

const which = 3;
const Message = tuple([instance(ArrayBuffer), unknown()]);
let moves = 0;
let refusedOnce = false;

function answered(
  socket: WebSocket,
  bytes: ArrayBuffer,
  outcome: AnswerOutcome,
  timed: number,
): boolean {
  const message = decodeClientMessage(new Uint8Array(bytes));

  if (!message.ok || message.value.kind.case !== "edit") {
    return false;
  }

  const { clientId, number, changes } = message.value.kind.value;

  if (changes[0]?.kind.case !== "setPoint") {
    return false;
  }

  moves += 1;

  if (outcome.case === "refused") {
    if (refusedOnce) {
      return false;
    }

    const mark = changes[0].kind.value.point?.x ?? 0;

    if (mark % 1000 >= timed) {
      return false;
    }

    refusedOnce = true;
  } else if (moves !== which) {
    return false;
  }

  const answer = encodeServerMessage({
    kind: { case: "answer", value: { clientId, editNumber: number, outcome } },
  });

  if (answer.ok) {
    socket.send(answer.bytes);
  }

  return answer.ok;
}

/**
 * The server answers one edit wrongly, and drops it. `refuse` refuses the first edit of a timed person.
 */
export function plant(fault: "drop" | "refuse", timed = 0): void {
  const outcome: AnswerOutcome =
    fault === "drop"
      ? { case: "saved", value: { position: 1 } }
      : { case: "refused", value: { reason: RefusalReason.canvasFull } };

  WebSocket.prototype.emit = function emitOrDrop(event: string | symbol, ...given: Array<unknown>) {
    return (
      (event === "message" && is(Message, given) && answered(this, given[0], outcome, timed)) ||
      EventEmitter.prototype.emit.call(this, event, ...given)
    );
  };
}
