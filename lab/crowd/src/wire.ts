import { type AnswerOutcome, RefusalReason } from "@sanguine.build/proto/v1";

import type { TimedMade } from "./told.ts";

const reasons = new Map<number, string>(
  Object.entries(RefusalReason).map(([name, reason]) => [reason, name]),
);

/** What the server's answer says the edit ended as. */
export function endOfAnswer(outcome: AnswerOutcome): string {
  return outcome.case === "refused"
    ? (reasons.get(outcome.value.reason) ?? "refused")
    : outcome.case;
}

export type WireAnswer = { readonly at: number; readonly end: string };

export type PageWire = {
  readonly sent: ReadonlyMap<number, number>;
  readonly answered: ReadonlyMap<number, WireAnswer>;
};

/**
 * The timed edit's times and end from the wire, never from the client's promise: the client can settle an
 * edit from its log entry before a refusal answer comes.
 */
export function withWireOf(each: TimedMade, began: number, wire: PageWire): TimedMade {
  const sent = wire.sent.get(each.mark);
  const answered = wire.answered.get(each.mark);

  return {
    ...each,
    sentMs: sent === undefined ? null : sent - began,
    answeredMs: answered === undefined ? null : answered.at - began,
    end: answered === undefined ? "open" : answered.end,
  };
}

export function sendWhenOpen(
  socket: { readonly readyState: number; readonly OPEN: number; send(bytes: Uint8Array): void },
  bytes: Uint8Array,
): number | null {
  if (socket.readyState !== socket.OPEN) {
    return null;
  }

  const at = performance.now();
  socket.send(bytes);

  return at;
}
