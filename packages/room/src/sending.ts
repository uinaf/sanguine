import { encodeServerMessage, type ServerMessageKind } from "@sanguine.build/proto/v1";

import { pieceBytes } from "./budget.ts";
import type { Log } from "./log.ts";
import type { Older } from "./older.ts";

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
  /** What goes to a reader at this place. Nothing at the end, and while an old page is on its way. */
  readonly at: (place: Place) => Piece | undefined;
  readonly isEnd: (place: Place) => boolean;
  /** Forgets what is encoded, when nobody needs it any more. */
  readonly tidy: () => void;
};

function cut(
  at: (position: number) => Uint8Array | undefined,
  { position, offset }: Place,
): Piece | undefined {
  const first = at(position + 1);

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
    entry = at(position + entries.length + 1);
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
  log: Log,
  older: Older,
  isBehind: () => boolean,
  keptPieceBytes: number,
  forReaders: (entry: Uint8Array) => Uint8Array | undefined = (entry) => entry,
): Pieces {
  const known = new Map<string, Piece>();
  let kept = 0;
  let isTidying = false;

  const at = (position: number): Uint8Array | undefined => {
    const entry = position > log.base() ? log.at(position) : older.at(position);

    return entry && forReaders(entry);
  };

  const nameOf = ({ position, offset }: Place): string =>
    position < log.base() || (log.at(position + 1)?.length ?? 0) > pieceBytes
      ? `${position} ${offset}`
      : `${position} of ${log.head()}`;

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
    if (isTidying) {
      return;
    }

    isTidying = true;
    queueMicrotask(() => {
      isTidying = false;

      if (!isBehind()) {
        older.forget();
        known.clear();
        kept = 0;
      }
    });
  }

  return {
    tidy,
    isEnd: ({ position }) => position >= log.head(),
    at: (place) => {
      const name = nameOf(place);
      const old = known.get(name);

      if (old !== undefined) {
        return old;
      }

      const piece = cut(at, place);

      if (piece === undefined) {
        tidy();
      } else {
        keep(name, piece);
      }

      return piece;
    },
  };
}
