import { encodeServerMessage, type ServerMessageKind } from "@sanguine.build/proto/v1";

import { inPieces } from "./groups.ts";

export class Broken extends Error {
  override readonly name = "Broken";
}

export function encode(kind: ServerMessageKind): Uint8Array {
  const message = encodeServerMessage({ kind });

  if (!message.ok) {
    throw new Broken(`the room made a message that the schema refuses: ${message.refusal.field}`);
  }

  return message.bytes;
}

/** Gives a part of the log, encoded for readers. */
export type Pieces = (after: number, upTo: number) => ReadonlyArray<Uint8Array>;

/** All readers that get the same part in one turn share its bytes. After the turn nobody keeps them. */
export function sharePieces(log: ReadonlyArray<Uint8Array>): Pieces {
  const known = new Map<string, ReadonlyArray<Uint8Array>>();

  return (after, upTo) => {
    const name = `${after} to ${upTo}`;

    const pieces =
      known.get(name) ??
      Array.from(inPieces(after, log.slice(after, upTo)), (value) =>
        encode({ case: "entries", value }),
      );

    if (known.size === 0) {
      queueMicrotask(() => {
        known.clear();
      });
    }

    known.set(name, pieces);

    return pieces;
  };
}
