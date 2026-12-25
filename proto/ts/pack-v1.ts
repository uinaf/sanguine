import { plainPartBytes } from "./budget.ts";
import { type Unpacked, unpackUpTo } from "./inflate.ts";

export type { Unpacked } from "./inflate.ts";

/**
 * Packs a part of a snapshot, as the core gave it. Do it once: the same bytes go to the database, to
 * the checker and to a page. Another runtime may pack the same part in another way, so compare what is
 * in it and never the packed bytes.
 */
export const packPart = async (part: Uint8Array): Promise<Uint8Array> => {
  const packed = new Blob([new Uint8Array(part)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));

  return new Uint8Array(await new Response(packed).arrayBuffer());
};

/**
 * What the core takes. Whatever is not `ok` is a damaged part: it is cut short or changed, something
 * follows it, or it has more than 256 KiB. A small one can hold gigabytes, so it is never unpacked to
 * the end.
 */
export const unpackPart = (packed: Uint8Array): Promise<Unpacked> =>
  unpackUpTo(packed, "gzip", plainPartBytes);
