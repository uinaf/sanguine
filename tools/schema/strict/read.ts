import { inflateRawSync } from "node:zlib";

export interface KnownField {
  readonly name: string;
  readonly kind: string;
  readonly many?: boolean;
  readonly message?: string;
  readonly deflated?: boolean;
  readonly values?: ReadonlyArray<number>;
}

export interface Known {
  readonly kinds: ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<number> }>;
  readonly fields: ReadonlyMap<number, KnownField>;
}

export interface Unknown {
  /** Like `CoreOutput.toStore.entries[0].changes[2].created`. */
  readonly path: string;
  /** A kind is a oneof without a case that the schema has. */
  readonly what: "field" | "kind" | "value";
  /** The number of the field or the enum value. A kind has none. */
  readonly number?: number;
}

const VARINT = 0;
const LENGTH = 2;

const FIXED = new Map([
  [1, 8],
  [5, 4],
]);

interface Part {
  readonly number: number;
  readonly wire: number;
  readonly value: number;
  readonly body: Uint8Array;
}

const NO_BODY = new Uint8Array(0);

const partsOf = (path: string, bytes: Uint8Array): ReadonlyArray<Part> => {
  const parts: Array<Part> = [];
  let at = 0;

  const broken = (): never => {
    throw new Error(`${path}: the bytes are not a message at byte ${at}`);
  };

  const varint = (): number => {
    let value = 0n;

    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[at] ?? broken();
      at += 1;
      value |= BigInt(byte & 127) << shift;

      if (byte < 128) {
        return Number(value);
      }
    }

    return broken();
  };

  while (at < bytes.length) {
    const key = varint();
    const number = Math.floor(key / 8);
    const wire = key % 8;

    if (wire === VARINT) {
      parts.push({ number, wire, value: varint(), body: NO_BODY });
      continue;
    }

    const size = wire === LENGTH ? varint() : (FIXED.get(wire) ?? broken());

    if (size > bytes.length - at) {
      broken();
    }

    parts.push({ number, wire, value: 0, body: bytes.subarray(at, at + size) });
    at += size;
  }

  return parts;
};

const wireOf = (kind: string): number =>
  kind === "message" || kind === "text" || kind === "bytes" ? LENGTH : VARINT;

export const unknownIn = (
  messages: ReadonlyMap<string, Known>,
  root: string,
  data: Uint8Array,
): ReadonlyArray<Unknown> => {
  const found: Array<Unknown> = [];

  const visit = (name: string, path: string, bytes: Uint8Array, unpacked: boolean): void => {
    const known = messages.get(name);

    if (known === undefined) {
      throw new Error(`the schema has no message ${name}`);
    }

    const counts = new Map<number, number>();

    for (const { number, wire, value, body } of partsOf(path, bytes)) {
      const field = known.fields.get(number);

      if (field === undefined) {
        found.push({ path, what: "field", number });
        continue;
      }

      if (wire !== wireOf(field.kind)) {
        throw new Error(`${path}.${field.name}: has the wrong wire type ${wire}`);
      }

      const count = counts.get(number) ?? 0;
      counts.set(number, count + 1);
      const here = `${path}.${field.name}${field.many === true ? `[${count}]` : ""}`;

      if (field.values?.includes(value) === false) {
        found.push({ path: here, what: "value", number: value });
      }

      if (field.message !== undefined) {
        const packed = field.deflated === true;

        if (packed && unpacked) {
          throw new Error(`${here}: is compressed twice`);
        }

        visit(field.message, here, packed ? inflateRawSync(body) : body, packed || unpacked);
      }
    }

    for (const { name: kind, fields } of known.kinds) {
      if (!fields.some((number) => counts.has(number))) {
        found.push({ path: `${path}.${kind}`, what: "kind" });
      }
    }
  };

  visit(root, root, data, false);

  return found;
};
