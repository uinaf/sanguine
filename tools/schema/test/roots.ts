import {
  decodeClientMessage,
  decodeCoreInput,
  decodeCoreOutput,
  type Decoded,
  decodeEdit,
  decodeEditContent,
  decodeEntry,
  decodeServerMessage,
  encodeClientMessage,
  encodeCoreInput,
  encodeCoreOutput,
  type Encoded,
  encodeEdit,
  encodeEditContent,
  encodeEntry,
  encodeServerMessage,
  hasUnknownClientMessage,
  hasUnknownCoreInput,
  hasUnknownCoreOutput,
  hasUnknownEdit,
  hasUnknownEditContent,
  hasUnknownEntry,
  hasUnknownKindClientMessage,
  hasUnknownKindCoreInput,
  hasUnknownKindCoreOutput,
  hasUnknownKindEdit,
  hasUnknownKindEditContent,
  hasUnknownKindEntry,
  hasUnknownKindServerMessage,
  hasUnknownServerMessage,
  type ReadRefusal,
} from "../../../proto/gen/v1.ts";
import { custom, parse } from "valibot";
import { isPlain, type Plain } from "./values.ts";

export type Recoded =
  | {
      readonly ok: true;
      readonly value: unknown;
      readonly again: Encoded;
      readonly hasUnknown: boolean;
      readonly hasUnknownKind: boolean;
    }
  | { readonly ok: false; readonly refusal: ReadRefusal };

export interface Root {
  readonly recode: (data: Uint8Array) => Recoded;
  readonly encode: (value: Plain) => Encoded;
}

const rootOf = <T>(
  decode: (data: Uint8Array) => Decoded<T>,
  encode: (value: T) => Encoded,
  hasUnknown: (value: T) => boolean,
  hasUnknownKind: (value: T) => boolean,
): Root => ({
  recode: (data) => {
    const decoded = decode(data);

    return decoded.ok
      ? {
          ok: true,
          value: decoded.value,
          again: encode(decoded.value),
          hasUnknown: hasUnknown(decoded.value),
          hasUnknownKind: hasUnknownKind(decoded.value),
        }
      : { ok: false, refusal: decoded.refusal };
  },
  encode: (value) => encode(parse(custom<T>(isPlain), value)),
});

export const roots: ReadonlyMap<string, Root> = new Map([
  ["Edit", rootOf(decodeEdit, encodeEdit, hasUnknownEdit, hasUnknownKindEdit)],
  [
    "EditContent",
    rootOf(decodeEditContent, encodeEditContent, hasUnknownEditContent, hasUnknownKindEditContent),
  ],
  ["Entry", rootOf(decodeEntry, encodeEntry, hasUnknownEntry, hasUnknownKindEntry)],
  [
    "CoreInput",
    rootOf(decodeCoreInput, encodeCoreInput, hasUnknownCoreInput, hasUnknownKindCoreInput),
  ],
  [
    "CoreOutput",
    rootOf(decodeCoreOutput, encodeCoreOutput, hasUnknownCoreOutput, hasUnknownKindCoreOutput),
  ],
  [
    "ClientMessage",
    rootOf(
      decodeClientMessage,
      encodeClientMessage,
      hasUnknownClientMessage,
      hasUnknownKindClientMessage,
    ),
  ],
  [
    "ServerMessage",
    rootOf(
      decodeServerMessage,
      encodeServerMessage,
      hasUnknownServerMessage,
      hasUnknownKindServerMessage,
    ),
  ],
]);
