import { sliceBytes } from "./budget.ts";

const inSlices = (data: Uint8Array): ReadableStream<Uint8Array<ArrayBuffer>> => {
  let at = 0;

  return new ReadableStream(
    {
      pull: (controller) => {
        if (at >= data.length) {
          controller.close();

          return;
        }

        controller.enqueue(data.slice(at, at + sliceBytes));
        at += sliceBytes;
      },
    },
    { highWaterMark: 0 },
  );
};

export type Unpacked =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "broken" | "too_large" };

/** Stops as soon as there are more than `most` bytes. */
export const unpackUpTo = async (
  packed: Uint8Array,
  format: CompressionFormat,
  most: number,
): Promise<Unpacked> => {
  const reader = inSlices(packed).pipeThrough(new DecompressionStream(format)).getReader();
  const bytes = new Uint8Array(most);
  let length = 0;

  for (;;) {
    const next = await reader.read().catch(() => undefined);

    if (next === undefined) {
      return { ok: false, reason: "broken" };
    }

    if (next.done) {
      return { ok: true, bytes: bytes.subarray(0, length) };
    }

    if (next.value.length > most - length) {
      await reader.cancel().catch(() => undefined);

      return { ok: false, reason: "too_large" };
    }

    bytes.set(next.value, length);
    length += next.value.length;
  }
};

export type Inflated =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "bad_deflate" | "wrong_size" };

export const inflate = async (deflate: Uint8Array, size: number): Promise<Inflated> => {
  const unpacked = await unpackUpTo(deflate, "deflate-raw", size);

  if (!unpacked.ok) {
    return { ok: false, reason: unpacked.reason === "broken" ? "bad_deflate" : "wrong_size" };
  }

  return unpacked.bytes.length === size ? unpacked : { ok: false, reason: "wrong_size" };
};
