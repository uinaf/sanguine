import type { Field, Message } from "../../tools/schema/src/model.ts";
import { innerOf, messageOf, strangeNumber } from "./tree.ts";
import type { Node, Nodes } from "./tree.ts";

/** One field of the schema on its way from the root, or the unknown field of a message. */
export interface Place {
  readonly name: string;
  readonly path: ReadonlyArray<number>;
  readonly message: Message;
  readonly field: Field | null;
}

export const placesOf = (
  root: string,
  name = root,
  path: ReadonlyArray<number> = [],
): ReadonlyArray<Place> => {
  const message = messageOf(root);

  return [
    { name: `${name}: unknown`, path, message, field: null },
    ...message.fields.flatMap((field) => {
      const inner = innerOf(root, field.name, field.type);
      const here: Place = { name: `${name}.${field.name}`, path, message, field };

      return [
        here,
        ...(inner === null
          ? []
          : placesOf(inner, `${name}.${field.name}`, [...path, field.number])),
      ];
    }),
  ];
};

export interface Change {
  readonly name: string;
  readonly change: (nodes: Nodes) => Nodes;
}

type OnValue<T> = Readonly<Record<string, (value: T) => T>>;

const textOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("utf8");

const orSame = (value: string, next: string): string => (next === "" ? value : next);

const text: OnValue<string> = {
  "in small letters": (value) => value.toLowerCase(),
  "in capital letters": (value) => value.toUpperCase(),
  "without spaces around it": (value) => orSame(value, value.trim()),
  normalized: (value) => value.normalize("NFC"),
  "only its first letter": (value) => value.slice(0, 1).toWellFormed(),
  "without its last letter": (value) => orSame(value, Array.from(value).slice(0, -1).join("")),
};

const bytes: OnValue<Uint8Array> = {
  "its first byte everywhere": (value) => value.map(() => value[0] ?? 0),
  "without its first byte": (value) => value.map((byte, at) => (at === 0 ? 0 : byte)),
  "without its last byte": (value) => value.map((byte, at) => (at === value.length - 1 ? 0 : byte)),
  backwards: (value) => value.toReversed(),
};

const lengths: OnValue<Uint8Array> = {
  "one byte shorter": (value) => value.slice(0, -1),
};

const small: OnValue<bigint> = {
  "at most 1": (value) => (value > 1n ? 1n : value),
  "at most 3": (value) => (value > 3n ? 3n : value),
  "without its lowest bit": (value) => (value > 1n ? value & ~1n : value),
};

const large: OnValue<bigint> = {
  "in 8 bits": (value) => BigInt.asUintN(8, value) || 1n,
  "in 32 bits": (value) => BigInt.asUintN(32, value) || 1n,
};

const signed: OnValue<bigint> = {
  "without its sign": (value) => value & ~1n,
  "in 8 bits": (value) => BigInt.asUintN(8, value),
  "in 32 bits": (value) => BigInt.asUintN(32, value),
};

const flag: OnValue<bigint> = { "always yes": () => 1n, "always no": () => 0n };

/** Outside a oneof, no is a field left out. */
const onFlag = (number: number): ReadonlyArray<Change> => [
  {
    name: "always yes",
    change: (nodes) => [...without(number)(nodes), { number, tag: "amount", amount: 1n }],
  },
  { name: "always no", change: without(number) },
];

const list: Readonly<Record<string, (nodes: Nodes) => Nodes>> = {
  "without the last": (nodes) => nodes.slice(0, -1),
  "only the first": (nodes) => nodes.slice(0, 1),
  backwards: (nodes) => nodes.toReversed(),
};

const changeAmount =
  (number: number, change: (amount: bigint) => bigint): Change["change"] =>
  (nodes) =>
    nodes.map((node) =>
      node.number === number && node.tag === "amount"
        ? { ...node, amount: change(node.amount) }
        : node,
    );

const changeContent =
  (number: number, change: (content: Uint8Array) => Uint8Array): Change["change"] =>
  (nodes) =>
    nodes.map((node) =>
      node.number === number && node.tag === "content"
        ? { ...node, content: change(node.content) }
        : node,
    );

const without =
  (number: number): Change["change"] =>
  (nodes) =>
    nodes.filter((node) => node.number !== number);

const onNumber = (number: number, all: OnValue<bigint>): ReadonlyArray<Change> =>
  Object.entries(all).map(([name, change]) => ({ name, change: changeAmount(number, change) }));

const onBytes = (number: number, all: OnValue<Uint8Array>): ReadonlyArray<Change> =>
  Object.entries(all).map(([name, change]) => ({ name, change: changeContent(number, change) }));

const onText = (number: number): ReadonlyArray<Change> =>
  onBytes(
    number,
    Object.fromEntries(
      Object.entries(text).map(([name, change]) => [
        name,
        (value: Uint8Array) => Buffer.from(change(textOf(value))),
      ]),
    ),
  );

const onList = (number: number): ReadonlyArray<Change> =>
  Object.entries(list).map(([name, change]) => ({
    name,
    change: (nodes) => [
      ...nodes.filter((node) => node.number !== number),
      ...change(nodes.filter((node) => node.number === number)),
    ],
  }));

/** What a core could do that does not look at all of a field. The message stays a valid one. */
export const lossesOf = ({ field }: Place): ReadonlyArray<Change> => {
  if (!field) {
    return [{ name: "not seen", change: without(strangeNumber) }];
  }

  const { number, type, maxCount, oneof } = field;
  const lists = maxCount === undefined ? [] : onList(number);

  switch (type.kind) {
    case "text":
      return [...lists, ...onText(number)];
    case "bytes": {
      const isFixed = type.minBytes === type.maxBytes;

      return maxCount === undefined
        ? [...onBytes(number, bytes), ...(isFixed ? [] : onBytes(number, lengths))]
        : lists;
    }

    case "unsigned":
      return onNumber(number, { ...small, ...(type.bits === 64 ? large : null) });
    case "enum":
      return onNumber(number, small);
    case "signed":
      return onNumber(number, signed);
    case "flag":
      return oneof === undefined ? onFlag(number) : onNumber(number, flag);
    case "message":
      return type.required || oneof !== undefined || maxCount !== undefined
        ? lists
        : [{ name: "left out", change: without(number) }];
  }
};

const strange: Node = { number: strangeNumber, tag: "amount", amount: 1n };

/** One wrong value for a field, as small as it can be. */
export const mistakeOf = ({ field }: Place): Change["change"] => {
  if (!field) {
    return (nodes) => [...nodes, strange];
  }

  const { number, type, maxCount, oneof } = field;

  if (type.kind === "flag" && oneof === undefined) {
    return (nodes) =>
      nodes.some((node) => node.number === number)
        ? without(number)(nodes)
        : [...nodes, { number, tag: "amount", amount: 1n }];
  }

  if (maxCount !== undefined || type.kind === "message") {
    return (nodes) => {
      const at = nodes.findLastIndex((node) => node.number === number);

      return at === -1 ? nodes : nodes.toSpliced(at, 1);
    };
  }

  if (type.kind === "text" || type.kind === "bytes") {
    return changeContent(number, otherContent);
  }

  if (type.kind === "flag") {
    return changeAmount(number, (amount) => amount ^ 1n);
  }

  return changeAmount(number, (amount) => amount + (type.kind === "signed" ? 2n : 1n));
};

const otherContent = (content: Uint8Array): Uint8Array => {
  const last = content.at(-1);

  return last === undefined || last > 127 ? Uint8Array.of(97) : content.with(-1, last ^ 1);
};
