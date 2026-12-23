import * as v1 from "../../../proto/gen/v1.ts";

export type Recoded =
  | {
      readonly ok: true;
      readonly value: unknown;
      readonly again: v1.Encoded;
      readonly hasUnknown: boolean;
      readonly hasUnknownKind: boolean;
    }
  | { readonly ok: false; readonly refusal: v1.ReadRefusal };

export interface Root {
  readonly recode: (data: Uint8Array) => Recoded;
  readonly encode: (value: unknown) => v1.Encoded;
}

const codecOf = <T>(
  decode: (data: Uint8Array) => v1.Decoded<T>,
  encode: (value: T) => v1.Encoded,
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
  // The tests build values from the schema, which TypeScript cannot follow.
  encode: (value) => encode(value as T),
});

export const roots: ReadonlyMap<string, Root> = new Map([
  ["Edit", codecOf(v1.decodeEdit, v1.encodeEdit, v1.hasUnknownEdit, v1.hasUnknownKindEdit)],
  [
    "EditContent",
    codecOf(
      v1.decodeEditContent,
      v1.encodeEditContent,
      v1.hasUnknownEditContent,
      v1.hasUnknownKindEditContent,
    ),
  ],
  ["Entry", codecOf(v1.decodeEntry, v1.encodeEntry, v1.hasUnknownEntry, v1.hasUnknownKindEntry)],
  [
    "CoreInput",
    codecOf(
      v1.decodeCoreInput,
      v1.encodeCoreInput,
      v1.hasUnknownCoreInput,
      v1.hasUnknownKindCoreInput,
    ),
  ],
  [
    "CoreOutput",
    codecOf(
      v1.decodeCoreOutput,
      v1.encodeCoreOutput,
      v1.hasUnknownCoreOutput,
      v1.hasUnknownKindCoreOutput,
    ),
  ],
  [
    "ClientMessage",
    codecOf(
      v1.decodeClientMessage,
      v1.encodeClientMessage,
      v1.hasUnknownClientMessage,
      v1.hasUnknownKindClientMessage,
    ),
  ],
  [
    "ServerMessage",
    codecOf(
      v1.decodeServerMessage,
      v1.encodeServerMessage,
      v1.hasUnknownServerMessage,
      v1.hasUnknownKindServerMessage,
    ),
  ],
]);

export const rootOf = (name: string): Root => {
  const root = roots.get(name);
  if (root === undefined) throw new Error(`no root ${name}`);

  return root;
};
