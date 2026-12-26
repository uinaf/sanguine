import { custom, parse } from "valibot";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { slotsOf } from "../src/layout.ts";
import { camel } from "../src/names.ts";
import { below, pick, type Random } from "./random.ts";

export type PlainValue =
  | undefined
  | boolean
  | number
  | string
  | Uint8Array
  | Plain
  | ReadonlyArray<PlainValue>;

export interface Plain {
  [name: string]: PlainValue;
}

export const isPlain = (value: unknown): value is Plain =>
  Object.getPrototypeOf(Object(value)) === Object.prototype;

const plainSchema = custom<Plain>(isPlain);

const itemsSchema = custom<ReadonlyArray<PlainValue>>(Array.isArray);

export const asPlain = (value: PlainValue): Plain => parse(plainSchema, value);

/** A typed message as the plain object that it is. */
export const plainOf = (message: object): Plain => parse(plainSchema, message);

export const asItems = (value: PlainValue): ReadonlyArray<PlainValue> => parse(itemsSchema, value);

const LETTERS = ["a", "b", "Z", "0", "-", "é", "漢", "🩸", "\u0000", "\ufeff", "\uffff"] as const;

const MOST_ITEMS = 3;

const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

const textOf = (random: Random, min: number, max: number): string => {
  const wanted = Math.max(min, below(random, Math.min(max, random() < 0.1 ? 300 : 24) + 1));
  let text = "";

  while (bytesOf(text) < wanted) {
    const next = random() < 0.8 ? "x" : pick(random, LETTERS);
    text += bytesOf(text) + bytesOf(next) <= max ? next : "x";
  }

  return text;
};

const numberOf = (random: Random, min: number, max: number): number => {
  const edges = [
    min,
    max,
    min + 1,
    max - 1,
    127,
    128,
    16_383,
    16_384,
    2 ** 32 - 1,
    2 ** 32,
    2 ** 49,
  ];

  const usable = edges.filter((edge) => edge >= min && edge <= max);

  return random() < 0.5
    ? (usable[below(random, usable.length)] ?? min)
    : Math.min(max, min + below(random, 2 ** below(random, 53)));
};

export const messageOf = (schema: Schema, name: string): Message => {
  const found = schema.messages.find((message) => message.name === name);

  if (found === undefined) {
    throw new Error(`no message ${name}`);
  }

  return found;
};

export interface Pair {
  readonly value: Plain;
  readonly plain: Plain;
}

const makeValue = (
  schema: Schema,
  type: FieldType,
  random: Random,
): { readonly value: PlainValue; readonly plain: PlainValue; readonly isDefault: boolean } => {
  switch (type.kind) {
    case "flag": {
      const value = random() < 0.5;

      return { value, plain: value, isDefault: !value };
    }

    case "unsigned": {
      const value = numberOf(random, type.min, type.max);

      return { value, plain: value, isDefault: value === 0 };
    }

    case "signed": {
      const size = numberOf(random, 0, Number.MAX_SAFE_INTEGER);
      const value = random() < 0.5 && size > 0 ? -size : size;

      return { value, plain: value, isDefault: value === 0 };
    }

    case "enum": {
      const value = numberOf(random, type.min, 0x7f_ff_ff_ff);

      return { value, plain: value, isDefault: value === 0 };
    }

    case "text": {
      const value = textOf(random, type.minBytes, type.maxBytes);

      return { value, plain: value, isDefault: value === "" };
    }

    case "bytes": {
      const extra = below(random, Math.min(type.maxBytes - type.minBytes, 40) + 1);
      const value = Uint8Array.from({ length: type.minBytes + extra }, () => below(random, 256));

      return { value, plain: value, isDefault: value.length === 0 };
    }

    case "message": {
      const { value, plain } = makeMessage(schema, messageOf(schema, type.name), random);

      return { value, plain, isDefault: false };
    }
  }
};

export const makeMessage = (schema: Schema, message: Message, random: Random): Pair => {
  const value: Plain = {};
  const plain: Plain = {};

  const single = (field: Field): void => {
    const name = camel(field.name);

    if (field.type.kind === "message" && !field.type.required && random() < 0.4) {
      value[name] = undefined;

      return;
    }

    const made = makeValue(schema, field.type, random);
    value[name] = made.value;

    if (!made.isDefault) {
      plain[name] = made.plain;
    }
  };

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const member = slot.members[below(random, slot.members.length + 1)];

      if (member === undefined) {
        value[camel(slot.oneof.name)] = { case: "unknown" };
      } else {
        const made = makeValue(schema, member.type, random);
        value[camel(slot.oneof.name)] = { case: camel(member.name), value: made.value };
        plain[camel(member.name)] = made.plain;
      }
    } else if (slot.field.maxCount === undefined) {
      const { type, name } = slot.field;
      const isBase = message.fields.some(({ countsFrom }) => countsFrom === name);

      single(
        isBase && type.kind === "unsigned"
          ? { ...slot.field, type: { ...type, max: type.max - MOST_ITEMS } }
          : slot.field,
      );
    } else {
      const items = Array.from({ length: below(random, MOST_ITEMS + 1) }, () =>
        makeValue(schema, slot.field.type, random),
      );

      value[camel(slot.field.name)] = items.map((item) => item.value);

      if (items.length > 0) {
        plain[camel(slot.field.name)] = items.map((item) => item.plain);
      }
    }
  }

  value["unknown"] = undefined;

  return { value, plain };
};

/** Every message in this one, where a newer peer can add a field. */
export const places = (schema: Schema, message: Message, value: Plain): ReadonlyArray<Plain> => [
  value,
  ...slotsOf(message).flatMap((slot) => {
    const chosen = slot.kind === "oneof" ? asPlain(value[camel(slot.oneof.name)]) : undefined;

    const field =
      slot.kind === "oneof"
        ? slot.members.find(({ name }) => camel(name) === chosen?.["case"])
        : slot.field;

    if (field?.type.kind !== "message") {
      return [];
    }

    const child = messageOf(schema, field.type.name);
    const found = chosen === undefined ? value[camel(field.name)] : chosen["value"];
    const items = field.maxCount === undefined ? [found] : asItems(found);

    return items.flatMap((item) =>
      item === undefined ? [] : places(schema, child, asPlain(item)),
    );
  }),
];

/** Leaves the value out, because printing a large one that was wrongly accepted takes all memory. */
export const refusalOf = <Refusal>(
  result: { readonly ok: true } | { readonly ok: false; readonly refusal: Refusal },
): Refusal | "accepted" => (result.ok ? "accepted" : result.refusal);

/** What names an edit, and what every EditContent and every Edit has. */
export const editName = { madeIn: "history", madeAt: 0, random: new Uint8Array(16) };
