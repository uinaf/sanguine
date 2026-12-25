import {
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
  hasUnknownCoreInput,
  hasUnknownCoreOutput,
  hasUnknownKindCoreInput,
  hasUnknownKindCoreOutput,
} from "../../../packages/core/gen/core.ts";
import {
  decodeClientMessage,
  type Decoded,
  decodeEdit,
  decodeEditContent,
  decodeEntry,
  decodeServerMessage,
  decodeSnapshotPart,
  encodeClientMessage,
  type Encoded,
  encodeEdit,
  encodeEditContent,
  encodeEntry,
  encodeServerMessage,
  encodeSnapshotPart,
  hasUnknownClientMessage,
  hasUnknownEdit,
  hasUnknownEditContent,
  hasUnknownKindClientMessage,
  hasUnknownKindEdit,
  hasUnknownKindEditContent,
  hasUnknownKindEntry,
  hasUnknownKindServerMessage,
  hasUnknownKindSnapshotPart,
  hasUnknownServerMessage,
  hasUnknownSnapshotPart,
  type ReadRefusal,
} from "../../../proto/gen/v1.ts";
import { custom, parse } from "valibot";
import { isPlain, plainOf, type Plain } from "./values.ts";

export type Recoded =
  | {
      readonly ok: true;
      readonly value: Plain;
      readonly again: Encoded;
      readonly hasUnknown: boolean;
      readonly hasUnknownKind: boolean;
    }
  | { readonly ok: false; readonly refusal: ReadRefusal };

export interface Root {
  readonly recode: (data: Uint8Array) => Recoded;
  readonly encode: (value: Plain) => Encoded;
}

const codecOf = <T extends object>(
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
          value: plainOf(decoded.value),
          again: encode(decoded.value),
          hasUnknown: hasUnknown(decoded.value),
          hasUnknownKind: hasUnknownKind(decoded.value),
        }
      : { ok: false, refusal: decoded.refusal };
  },
  encode: (value) => encode(parse(custom<T>(isPlain), value)),
});

export const roots: ReadonlyMap<string, Root> = new Map([
  ["Edit", codecOf(decodeEdit, encodeEdit, hasUnknownEdit, hasUnknownKindEdit)],
  [
    "EditContent",
    codecOf(decodeEditContent, encodeEditContent, hasUnknownEditContent, hasUnknownKindEditContent),
  ],
  ["Entry", codecOf(decodeEntry, encodeEntry, () => false, hasUnknownKindEntry)],
  [
    "SnapshotPart",
    codecOf(
      decodeSnapshotPart,
      encodeSnapshotPart,
      hasUnknownSnapshotPart,
      hasUnknownKindSnapshotPart,
    ),
  ],
  [
    "CoreInput",
    codecOf(decodeCoreInput, encodeCoreInput, hasUnknownCoreInput, hasUnknownKindCoreInput),
  ],
  [
    "CoreOutput",
    codecOf(decodeCoreOutput, encodeCoreOutput, hasUnknownCoreOutput, hasUnknownKindCoreOutput),
  ],
  [
    "ClientMessage",
    codecOf(
      decodeClientMessage,
      encodeClientMessage,
      hasUnknownClientMessage,
      hasUnknownKindClientMessage,
    ),
  ],
  [
    "ServerMessage",
    codecOf(
      decodeServerMessage,
      encodeServerMessage,
      hasUnknownServerMessage,
      hasUnknownKindServerMessage,
    ),
  ],
]);

export const rootOf = (name: string): Root => {
  const root = roots.get(name);

  if (root === undefined) {
    throw new Error(`no root ${name}`);
  }

  return root;
};
