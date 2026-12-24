import { join } from "node:path";

import type { FieldType, Message } from "../../tools/schema/src/model.ts";
import { readProtocols } from "../../tools/schema/src/protocol.ts";

const { internal } = await readProtocols(join(import.meta.dirname, "../.."));

if (!internal) {
  throw new Error("the schema of the core is gone");
}

export const { schema } = internal;

const messages = new Map(schema.messages.map((message) => [message.name, message]));

export const messageOf = (name: string): Message => {
  const message = messages.get(name);

  if (!message) {
    throw new Error(`the schema has no message ${name}`);
  }

  return message;
};

/** One field on the wire. It knows nothing of the codec that the model uses. */
export type Node =
  | { readonly number: number; readonly tag: "amount"; readonly amount: bigint }
  | { readonly number: number; readonly tag: "content"; readonly content: Uint8Array }
  | { readonly number: number; readonly tag: "message"; readonly nodes: ReadonlyArray<Node> };

export type Nodes = ReadonlyArray<Node>;

export const strangeNumber = 100;

const encodedEntries: ReadonlySet<string> = new Set(["Entries.entries", "Batch.entries"]);

export const innerOf = (message: string, field: string, type: FieldType): string | null => {
  if (encodedEntries.has(`${message}.${field}`)) {
    return "Entry";
  }

  return type.kind === "message" ? type.name : null;
};

export const parse = (bytes: Uint8Array, name: string): Nodes => {
  const nodes: Array<Node> = [];
  const { fields } = messageOf(name);
  let at = 0;

  const varint = (): bigint => {
    let value = 0n;

    for (let shift = 0n; ; shift += 7n) {
      const byte = bytes[at] ?? 0;
      at += 1;
      value |= BigInt(byte & 127) << shift;

      if (byte < 128) {
        return value;
      }
    }
  };

  while (at < bytes.length) {
    const key = Number(varint());
    const number = key >>> 3;

    if (number === 0) {
      throw new Error("these bytes are not a message");
    }

    const field = fields.find((one) => one.number === number);
    const amount = varint();

    if ((key & 7) === 0) {
      nodes.push({ number, tag: "amount", amount });
      continue;
    }

    const content = bytes.subarray(at, at + Number(amount));
    const inner = field ? innerOf(name, field.name, field.type) : null;
    at += content.length;
    nodes.push(
      inner === null
        ? { number, tag: "content", content }
        : { number, tag: "message", nodes: parse(content, inner) },
    );
  }

  return nodes;
};

const varintOf = (value: bigint): Uint8Array => {
  const bytes: Array<number> = [];
  let left = value;

  while (left > 127n) {
    bytes.push(Number(left & 127n) | 128);
    left >>= 7n;
  }

  return Uint8Array.from([...bytes, Number(left)]);
};

export const write = (nodes: Nodes): Uint8Array =>
  Buffer.concat(
    nodes.flatMap((node) => {
      if (node.tag === "amount") {
        return [varintOf(BigInt(node.number * 8)), varintOf(node.amount)];
      }

      const content = node.tag === "content" ? node.content : write(node.nodes);

      return [varintOf(BigInt(node.number * 8 + 2)), varintOf(BigInt(content.length)), content];
    }),
  );

/** Changes the fields of each message that the path leads to. */
export const changeAt = (
  nodes: Nodes,
  path: ReadonlyArray<number>,
  change: (nodes: Nodes) => Nodes,
): Nodes => {
  const [first, ...rest] = path;

  if (first === undefined) {
    return change(nodes);
  }

  return nodes.map((node) =>
    node.number === first && node.tag === "message"
      ? { ...node, nodes: changeAt(node.nodes, rest, change) }
      : node,
  );
};
