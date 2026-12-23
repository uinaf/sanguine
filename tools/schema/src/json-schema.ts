import { isOptional, slotsOf } from "./layout.ts";
import {
  type Enum,
  type EnumValue,
  type Field,
  type FieldType,
  MAX_ENUM,
  MAX_NUMBER,
  type Message,
  type Schema,
  SchemaError,
} from "./model.ts";
import { camel } from "./names.ts";

type Json = string | number | boolean | ReadonlyArray<Json> | { readonly [key: string]: Json };

type JsonObject = Readonly<Record<string, Json>>;

const DIGIT = "[A-Za-z0-9+/]";
const TWO_LEFT = `${DIGIT}[AQgw]==`;
const ONE_LEFT = `${DIGIT}{2}[AEIMQUYcgkosw048]=`;

/**
 * The one spelling that an encoder writes. A step for every four digits overflows the stack of V8
 * between 1 and 8 MiB, so most steps take 1,000.
 */
const BASE64 = `^(?:${DIGIT}{1000})*(?:${DIGIT}{4}){0,249}(?:${TWO_LEFT}|${ONE_LEFT})?$`;

const digitsFor = (bytes: number): number => 4 * Math.ceil(bytes / 3);

const base64 = (where: string, min: number, max: number): JsonObject => {
  const head = { type: "string", contentEncoding: "base64" };

  if (min === max) {
    const end = ["", TWO_LEFT, ONE_LEFT][max % 3] ?? "";

    return { ...head, pattern: `^${DIGIT}{${4 * Math.floor(max / 3)}}${end}$` };
  }

  if (min > 1) {
    throw new SchemaError(`${where}: JSON Schema needs min_bytes 0 or 1, or a fixed length`);
  }

  const digits = digitsFor(max);
  const padding = "=".repeat((3 - (max % 3)) % 3);

  return {
    ...head,
    ...(min === 0 ? {} : { minLength: digitsFor(min) }),
    maxLength: digits,
    pattern: BASE64,
    ...(padding === ""
      ? {}
      : {
          anyOf: [
            { type: "string", maxLength: digits - 4 },
            { type: "string", pattern: `${padding}$` },
          ],
        }),
  };
};

const described = (parts: ReadonlyArray<string | undefined>): JsonObject => {
  const text = parts
    .filter((part) => part !== undefined)
    .map((part) => part.replaceAll("\n", " "))
    .join(" ");

  return text === "" ? {} : { description: text };
};

const between = (min: number, max: number): string =>
  min === max ? `${max}` : min === 0 ? `At most ${max}` : `${min} to ${max}`;

const enumOf = (enums: ReadonlyArray<Enum>, name: string, min: number): JsonObject => {
  const values = enums.find((found) => found.name === name)?.values ?? [];

  const known = ({ name: title, number, comment }: EnumValue): JsonObject => ({
    const: number,
    title: camel(title),
    ...described([comment]),
  });

  return {
    anyOf: [
      ...values.filter(({ number }) => number >= min).map(known),
      {
        type: "integer",
        minimum: values.length,
        maximum: MAX_ENUM,
        description: "A number that only a newer peer knows.",
      },
    ],
  };
};

const typeOf = (enums: ReadonlyArray<Enum>, where: string, type: FieldType): JsonObject => {
  switch (type.kind) {
    case "flag":
      return { type: "boolean" };
    case "unsigned":
      return { type: "integer", minimum: type.min, maximum: type.max };
    case "signed":
      return { type: "integer", minimum: -MAX_NUMBER, maximum: MAX_NUMBER };
    case "enum":
      return enumOf(enums, type.name, type.min);
    case "text":
      return {
        type: "string",
        ...(type.minBytes === 0 ? {} : { minLength: Math.ceil(type.minBytes / 4) }),
        maxLength: type.maxBytes,
      };
    case "bytes":
      return base64(where, type.minBytes, type.maxBytes);
    case "message":
      return { $ref: `#/$defs/${type.name}` };
  }
};

const sizeOf = ({ type, maxCount }: Field): string | undefined => {
  if (type.kind !== "text" && type.kind !== "bytes") {
    return undefined;
  }

  const each = maxCount === undefined ? "" : " in each item";
  const form = type.kind === "text" ? " in UTF-8" : "";

  return `${between(type.minBytes, type.maxBytes)} bytes${form}${each}.`;
};

const closed = (
  properties: Readonly<Record<string, JsonObject>>,
  optional: ReadonlySet<string>,
) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((name) => !optional.has(name)),
  additionalProperties: false,
});

const messageOf = (enums: ReadonlyArray<Enum>, message: Message): JsonObject => {
  const optional = new Set(["unknown"]);
  const properties: Record<string, JsonObject> = {};

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const options = slot.members.map((member) => ({
        ...closed(
          {
            case: { const: camel(member.name) },
            value: typeOf(enums, `${message.name}.${member.name}`, member.type),
          },
          new Set(),
        ),
        ...described([member.comment, sizeOf(member)]),
      }));

      properties[camel(slot.oneof.name)] = {
        anyOf: [
          ...options,
          {
            ...closed({ case: { const: "unknown" } }, new Set()),
            description: "None, or one that only a newer peer knows.",
          },
        ],
        ...described([slot.oneof.comment]),
      };

      continue;
    }

    const { field } = slot;
    const name = camel(field.name);
    const type = typeOf(enums, `${message.name}.${field.name}`, field.type);

    if (isOptional(field)) {
      optional.add(name);
    }

    const counts =
      field.countsFrom === undefined
        ? undefined
        : `${camel(field.countsFrom)} and the number of items are together at most ${MAX_NUMBER}.`;

    properties[name] = {
      ...(field.maxCount === undefined
        ? type
        : { type: "array", items: type, maxItems: field.maxCount }),
      ...described([field.comment, sizeOf(field), counts]),
    };
  }

  properties["unknown"] = {
    type: "string",
    contentEncoding: "base64",
    pattern: BASE64,
    description: "Fields that only a newer peer knows, in their binary form.",
  };

  const { maxBytes, maxItems } = message;

  return {
    ...described([
      message.comment,
      maxBytes === undefined ? undefined : `At most ${maxBytes} bytes in the binary form.`,
      maxItems === undefined ? undefined : `At most ${maxItems} items in all its lists together.`,
    ]),
    ...closed(properties, optional),
  };
};

const ABOUT = [
  "The messages as JSON, one definition for each.",
  "Whoever takes JSON from others must also write the message with the codec, which has the last word.",
  "JSON Schema cannot count bytes of UTF-8, the size of the binary form, or the items of all lists together.",
  "It counts characters, which are never more than the bytes, so it refuses nothing that the codec takes.",
  "It also cannot see half of a surrogate pair in a text, or whether unknown holds real fields.",
  "Bytes are base64 with padding, in the one spelling that an encoder writes.",
  `Numbers are whole and at most ${MAX_NUMBER} away from 0. A JSON parser that rounds does it before this check.`,
  "Minus zero is taken and becomes 0.",
  "A key that is not listed is refused, because the binary form could not carry it on.",
].join(" ");

export const jsonSchema = (schema: Schema, source: string): string => {
  const document = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $comment: `Generated from ${source} by tools/schema. Do not edit.`,
    title: schema.package,
    description: ABOUT,
    $defs: Object.fromEntries(
      schema.messages.map((message) => [message.name, messageOf(schema.enums, message)]),
    ),
  };

  return `${JSON.stringify(document, undefined, 2)}\n`;
};
