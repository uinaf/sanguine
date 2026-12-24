import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Result, Schema as EffectSchema } from "effect";
import { boolean, custom, instance, nan, number, parse, string, union } from "valibot";
import {
  ClientMessage,
  CoreInput,
  CoreOutput,
  Edit,
  EditContent,
  Entry,
  ServerMessage,
} from "../../../proto/effect/gen/v1.ts";
import { slotsOf } from "../src/layout.ts";
import type { FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import {
  asItems,
  asPlain,
  isPlain,
  messageOf,
  type Plain,
  plainOf,
  type PlainValue,
} from "./values.ts";

export interface JsonObject {
  readonly [key: string]: Json;
}

export type Json = null | boolean | number | string | JsonObject | ReadonlyArray<Json>;

export const isList = (json: Json): json is ReadonlyArray<Json> => Array.isArray(json);

export const isObject = (json: Json): json is JsonObject => isPlain(json);

const anyJson = custom<Json>(() => true);

export const readJson = (text: string): Json => parse(anyJson, JSON.parse(text));

/** JSON as it is after a trip as text. */
export const sent = (value: object | Json): Json => readJson(JSON.stringify(value));

const scalar = union([boolean(), number(), nan(), string()]);

const base64Of = (value: PlainValue): string => {
  const { buffer, byteOffset, length } = parse(instance(Uint8Array), value);

  return Buffer.from(buffer, byteOffset, length).toString("base64");
};

const jsonValue = (schema: Schema, type: FieldType, value: PlainValue): Json => {
  switch (type.kind) {
    case "message":
      return jsonOf(schema, messageOf(schema, type.name), asPlain(value));
    case "bytes":
      return base64Of(value);
    case "flag":
    case "unsigned":
    case "signed":
    case "enum":
    case "text":
      return parse(scalar, value);
  }
};

/** The JSON of a message by the rules that the schema document states, made without either schema. */
export const jsonOf = (schema: Schema, message: Message, value: Plain): JsonObject => {
  const json: Record<string, Json> = {};

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const name = camel(slot.oneof.name);
      const chosen = asPlain(value[name]);
      const member = slot.members.find((field) => camel(field.name) === chosen["case"]);

      json[name] =
        member === undefined
          ? { case: "unknown" }
          : {
              case: camel(member.name),
              value: jsonValue(schema, member.type, chosen["value"]),
            };

      continue;
    }

    const { type, maxCount } = slot.field;
    const name = camel(slot.field.name);
    const found = value[name];

    if (maxCount !== undefined) {
      json[name] = asItems(found).map((item) => jsonValue(schema, type, item));
    } else if (found !== undefined) {
      json[name] = jsonValue(schema, type, found);
    }
  }

  if (value["unknown"] !== undefined) {
    json["unknown"] = base64Of(value["unknown"]);
  }

  return json;
};

const objectIn = (json: Json | undefined): JsonObject => {
  if (json === undefined || !isObject(json)) {
    throw new TypeError("not an object");
  }

  return json;
};

const listIn = (json: Json | undefined): ReadonlyArray<Json> => {
  if (json === undefined || !isList(json)) {
    throw new TypeError("not a list");
  }

  return json;
};

const plainValue = (schema: Schema, type: FieldType, json: Json | undefined): PlainValue => {
  if (type.kind === "message") {
    return plainOfJson(schema, messageOf(schema, type.name), objectIn(json));
  }

  const value = parse(scalar, json);

  return type.kind === "bytes" ? Uint8Array.from(Buffer.from(String(value), "base64")) : value;
};

/** The message in JSON that JSON Schema has accepted. */
export const plainOfJson = (schema: Schema, message: Message, json: Json): Plain => {
  const from = objectIn(json);
  const value: Plain = {};

  for (const slot of slotsOf(message)) {
    if (slot.kind === "oneof") {
      const name = camel(slot.oneof.name);
      const chosen = objectIn(from[name]);
      const member = slot.members.find((field) => camel(field.name) === chosen["case"]);

      value[name] =
        member === undefined
          ? { case: "unknown" }
          : { case: camel(member.name), value: plainValue(schema, member.type, chosen["value"]) };

      continue;
    }

    const { type, maxCount } = slot.field;
    const name = camel(slot.field.name);
    const found = from[name];

    if (maxCount !== undefined) {
      value[name] = listIn(found).map((item) => plainValue(schema, type, item));
    } else if (found !== undefined) {
      value[name] = plainValue(schema, type, found);
    }
  }

  if (from["unknown"] !== undefined) {
    value["unknown"] = Uint8Array.from(Buffer.from(String(from["unknown"]), "base64"));
  }

  return value;
};

export type Verdict =
  | { readonly ok: true; readonly value: Plain }
  | { readonly ok: false; readonly why: string };

export interface InEffect {
  readonly is: (value: Plain) => boolean;
  readonly fromJson: (json: Json) => Verdict;
  readonly toJson: (value: Plain) => Json;
}

const inEffect = <T extends object, E>(schema: EffectSchema.Codec<T, E>): InEffect => {
  const is = EffectSchema.is(schema);
  const decode = EffectSchema.decodeUnknownResult(schema);
  const encode = EffectSchema.encodeUnknownSync(schema);

  return {
    is,
    fromJson: (json) =>
      Result.match(decode(json), {
        onSuccess: (value): Verdict => ({ ok: true, value: plainOf(value) }),
        onFailure: ({ message }): Verdict => ({ ok: false, why: message }),
      }),
    toJson: (value) => sent(parse(custom<object>(isPlain), encode(value))),
  };
};

export const effects: ReadonlyMap<string, InEffect> = new Map([
  ["Edit", inEffect(Edit)],
  ["EditContent", inEffect(EditContent)],
  ["Entry", inEffect(Entry)],
  ["CoreInput", inEffect(CoreInput)],
  ["CoreOutput", inEffect(CoreOutput)],
  ["ClientMessage", inEffect(ClientMessage)],
  ["ServerMessage", inEffect(ServerMessage)],
]);

export const effectOf = (name: string): InEffect => {
  const found = effects.get(name);

  if (found === undefined) {
    throw new Error(`no Effect Schema ${name}`);
  }

  return found;
};

const document = objectIn(
  readJson(readFileSync(resolve(import.meta.dirname, "../../../proto/gen/v1.schema.json"), "utf8")),
);

const ajv = new Ajv2020({ strict: true, allowMatchingProperties: true });

ajv.addSchema(document, "v1");

/** What a validator says that knows nothing about us. */
export const jsonSchemaTakes = (name: string, json: Json): boolean => {
  const validate = ajv.getSchema(`v1#/$defs/${name}`);

  if (validate === undefined) {
    throw new Error(`no JSON Schema ${name}`);
  }

  return validate(json) === true;
};
