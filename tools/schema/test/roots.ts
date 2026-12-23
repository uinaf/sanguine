import * as v1 from "../../../proto/gen/v1.ts";

export type Recoded =
  | { readonly ok: true; readonly value: unknown; readonly again: v1.Encoded }
  | { readonly ok: false; readonly refusal: v1.ReadRefusal };

const recoder =
  <T>(decode: (data: Uint8Array) => v1.Decoded<T>, encode: (value: T) => v1.Encoded) =>
  (data: Uint8Array): Recoded => {
    const decoded = decode(data);

    return decoded.ok
      ? { ok: true, value: decoded.value, again: encode(decoded.value) }
      : { ok: false, refusal: decoded.refusal };
  };

export const roots: ReadonlyMap<string, (data: Uint8Array) => Recoded> = new Map([
  ["Edit", recoder(v1.decodeEdit, v1.encodeEdit)],
  ["EditContent", recoder(v1.decodeEditContent, v1.encodeEditContent)],
  ["Entry", recoder(v1.decodeEntry, v1.encodeEntry)],
  ["CoreInput", recoder(v1.decodeCoreInput, v1.encodeCoreInput)],
  ["CoreOutput", recoder(v1.decodeCoreOutput, v1.encodeCoreOutput)],
  ["ClientMessage", recoder(v1.decodeClientMessage, v1.encodeClientMessage)],
  ["ServerMessage", recoder(v1.decodeServerMessage, v1.encodeServerMessage)],
]);
