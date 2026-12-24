import { decodeServerMessage, type ServerMessage, type ServerMessageKind } from "../gen/v1.ts";
import { inflate } from "./inflate.ts";
import type { ReadRefusal } from "./wire.ts";

export interface OpenServerMessage extends ServerMessage {
  readonly kind: Exclude<ServerMessageKind, { readonly case: "compressed" }>;
}

export type OpenRefusal =
  | (ReadRefusal & { readonly in: "message" | "unpacked" })
  | { readonly reason: "bad_deflate" | "wrong_size" | "compressed_twice" };

export type Opened =
  | { readonly ok: true; readonly value: OpenServerMessage }
  | { readonly ok: false; readonly refusal: OpenRefusal };

/**
 * Opens a server message, compressed or not.
 *
 * A compressed one needs `DecompressionStream` with `deflate-raw`: Chrome 103, Firefox 113,
 * Safari 16.4 or Node 20.12. Without it the promise rejects with the error of the runtime. Today's
 * browsers and Node 24.15, 25.8.1 and 26 refuse bytes after the end of the stream. Older Node
 * ignores them.
 */
export const openServerMessage = async (data: Uint8Array): Promise<Opened> => {
  const outer = decodeServerMessage(data);

  if (!outer.ok) {
    return { ok: false, refusal: { ...outer.refusal, in: "message" } };
  }

  const { kind } = outer.value;

  if (kind.case !== "compressed") {
    return { ok: true, value: { ...outer.value, kind } };
  }

  const unpacked = await inflate(kind.value.deflate, kind.value.size);

  if (!unpacked.ok) {
    return { ok: false, refusal: { reason: unpacked.reason } };
  }

  const inner = decodeServerMessage(unpacked.bytes);

  if (!inner.ok) {
    return { ok: false, refusal: { ...inner.refusal, in: "unpacked" } };
  }

  const { kind: opened } = inner.value;

  return opened.case === "compressed"
    ? { ok: false, refusal: { reason: "compressed_twice" } }
    : { ok: true, value: { ...inner.value, kind: opened } };
};
