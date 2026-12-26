import { encodeServerMessage, type ServerMessageKind } from "@sanguine.build/proto/v1";

import { pieceBytes } from "./budget.ts";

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

/** After so many whole entries, and in a larger one after so many bytes of the next. */
export type Place = { readonly position: number; readonly offset: number };

export type Piece = { readonly bytes: Uint8Array; readonly next: Place };

export type Pieces = {
  /** What goes to a reader at this place, or nothing at the end of the log. */
  readonly at: (place: Place) => Piece | undefined;
  readonly isEnd: (place: Place) => boolean;
  /** Forgets what is encoded, when nobody needs it any more. */
  readonly tidy: () => void;
};

function cut(log: ReadonlyArray<Uint8Array>, { position, offset }: Place): Piece | undefined {
  const first = log[position];

  if (first === undefined) {
    return undefined;
  }

  if (first.length > pieceBytes) {
    const end = offset + pieceBytes;
    const bytes = first.subarray(offset, end);

    return {
      bytes: encode({
        case: "part",
        value: { position: position + 1, offset, size: first.length, bytes },
      }),
      next: end < first.length ? { position, offset: end } : { position: position + 1, offset: 0 },
    };
  }

  const entries: Array<Uint8Array> = [];
  let size = 0;

  for (let entry: Uint8Array | undefined = first; entry !== undefined;) {
    size += entry.length;

    if (size > pieceBytes) {
      break;
    }

    entries.push(entry);
    entry = log[position + entries.length];
  }

  return {
    bytes: encode({ case: "entries", value: { after: position, entries } }),
    next: { position: position + entries.length, offset: 0 },
  };
}

/**
 * Cuts the log for the readers. The cuts depend only on the log and the place, so all readers at one
 * place share the bytes. The room keeps them while somebody is behind, and may forget any of them.
 */
export function sharePieces(
  log: ReadonlyArray<Uint8Array>,
  isBehind: () => boolean,
  keptPieceBytes: number,
): Pieces {
  const known = new Map<string, Piece>();
  let kept = 0;
  let isTidying = false;

  const nameOf = ({ position, offset }: Place): string =>
    (log[position]?.length ?? 0) > pieceBytes
      ? `${position} ${offset}`
      : `${position} of ${log.length}`;

  function keep(name: string, piece: Piece): void {
    known.set(name, piece);
    kept += piece.bytes.length;

    for (const [oldest, { bytes }] of known) {
      if (kept <= keptPieceBytes) {
        return;
      }

      known.delete(oldest);
      kept -= bytes.length;
    }
  }

  function tidy(): void {
    if (isTidying || known.size === 0) {
      return;
    }

    isTidying = true;
    queueMicrotask(() => {
      isTidying = false;

      if (!isBehind()) {
        known.clear();
        kept = 0;
      }
    });
  }

  return {
    tidy,
    isEnd: ({ position }) => position >= log.length,
    at: (place) => {
      const name = nameOf(place);
      const old = known.get(name);

      if (old !== undefined) {
        return old;
      }

      const piece = cut(log, place);

      if (piece === undefined) {
        tidy();
      } else {
        keep(name, piece);
      }

      return piece;
    },
  };
}
