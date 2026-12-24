import { sliceBytes } from "./budget.ts";

export type Inflated =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "bad_deflate" | "wrong_size" };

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

export const inflate = async (deflate: Uint8Array, size: number): Promise<Inflated> => {
  const reader = inSlices(deflate).pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const bytes = new Uint8Array(size);
  let length = 0;

  for (;;) {
    const next = await reader.read().catch(() => undefined);

    if (next === undefined) {
      return { ok: false, reason: "bad_deflate" };
    }

    if (next.done) {
      return length === size ? { ok: true, bytes } : { ok: false, reason: "wrong_size" };
    }

    if (next.value.length > size - length) {
      await reader.cancel().catch(() => undefined);

      return { ok: false, reason: "wrong_size" };
    }

    bytes.set(next.value, length);
    length += next.value.length;
  }
};
