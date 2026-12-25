import { type EntryPart, maxBytes } from "@sanguine.build/proto/v1";

/** An entry whose later parts are still on their way. */
export type Unfinished = { position: number; entry: Uint8Array; received: number };

/** Adds one part to what came before it. Nothing when it does not follow. */
export function addPart(
  known: Unfinished | undefined,
  { position, offset, size, bytes }: EntryPart,
): Unfinished | undefined {
  const received = offset + bytes.length;

  const follows =
    known === undefined
      ? offset === 0
      : offset === known.received && position === known.position && size === known.entry.length;

  if (!follows || received > size || size > maxBytes.entry) {
    return undefined;
  }

  const entry = known?.entry ?? new Uint8Array(size);

  entry.set(bytes, offset);

  return { position, entry, received };
}
