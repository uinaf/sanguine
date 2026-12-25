import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Result, Schema as EffectSchema } from "effect";
import {
  array,
  boolean,
  custom,
  instance,
  is as isA,
  looseObject,
  nan,
  number,
  optional,
  parse,
  string,
  union,
} from "valibot";
import {
  ClientMessage,
  Edit,
  EditContent,
  Entry,
  ServerMessage,
  SnapshotPart,
} from "../../../proto/effect/gen/v1.ts";
import {
  readClientMessageJson,
  readEditContentJson,
  readEditJson,
  readEntryJson,
  type ReadJson,
  readServerMessageJson,
  readSnapshotPartJson,
  writeClientMessageJson,
  writeEditContentJson,
  writeEditJson,
  writeEntryJson,
  writeServerMessageJson,
  writeSnapshotPartJson,
  type WrittenJson,
} from "../../../proto/gen/v1.json.ts";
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

export const isObject = (json: Json | undefined): json is JsonObject => isPlain(json);

const anyJson = custom<Json>(() => true);

export const readJson = (text: string): Json => parse(anyJson, JSON.parse(text));

/** JSON as it is after a trip as text. */
export const sent = (value: object | Json): Json => readJson(JSON.stringify(value));

const scalar = union([boolean(), number(), nan(), string()]);

const faults = array(
  looseObject({ message: string(), path: optional(array(union([string(), number()])), []) }),
);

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

export type Path = ReadonlyArray<string | number>;

/** The name that the codec has for what lies at a path. */
export const fieldAt = (schema: Schema, root: string, json: Json, path: Path): string => {
  let message = messageOf(schema, root);
  let here: Json | undefined = json;
  let named = root;
  let inOption = false;

  for (const key of path) {
    here = isObject(here) ? here[key] : listIn(here)[Number(key)];

    if (isA(number(), key) || inOption) {
      inOption = false;
      continue;
    }

    const slot = slotsOf(message).find((found) =>
      found.kind === "oneof" ? camel(found.oneof.name) === key : camel(found.field.name) === key,
    );

    inOption = slot?.kind === "oneof";
    const chosen = slot?.kind === "oneof" ? objectIn(here)["case"] : undefined;

    const field =
      slot?.kind === "oneof"
        ? slot.members.find(({ name }) => camel(name) === chosen)
        : slot?.field;

    named = `${message.name}.${field === undefined ? key : camel(field.name)}`;

    if (field?.type.kind === "message") {
      message = messageOf(schema, field.type.name);
    }
  }

  return named;
};

export interface Fault {
  readonly path: Path;
  readonly message: string;
}

export type Verdict =
  | { readonly ok: true; readonly value: Plain }
  | { readonly ok: false; readonly why: string };

/** The reader and the writer without Effect, for one message. */
export interface InJson {
  readonly read: (json: Json) => ReadJson<object>;
  readonly write: (value: Plain) => WrittenJson<object>;
}

const inJson = <T extends object, J extends object>(
  read: (json: Json) => ReadJson<T>,
  write: (value: T) => WrittenJson<J>,
): InJson => ({ read, write: (value) => write(parse(custom<T>(isPlain), value)) });

const inJsonByName: ReadonlyMap<string, InJson> = new Map([
  ["Edit", inJson(readEditJson, writeEditJson)],
  ["EditContent", inJson(readEditContentJson, writeEditContentJson)],
  ["Entry", inJson(readEntryJson, writeEntryJson)],
  ["SnapshotPart", inJson(readSnapshotPartJson, writeSnapshotPartJson)],
  ["ClientMessage", inJson(readClientMessageJson, writeClientMessageJson)],
  ["ServerMessage", inJson(readServerMessageJson, writeServerMessageJson)],
]);

export const inJsonOf = (name: string): InJson => {
  const found = inJsonByName.get(name);

  if (found === undefined) {
    throw new Error(`no reader of JSON for ${name}`);
  }

  return found;
};

export interface InEffect {
  readonly is: (value: Plain) => boolean;
  readonly fromJson: (json: Json) => Verdict;
  readonly toJson: (value: Plain) => Json;
  readonly faultsInJson: (json: Json) => ReadonlyArray<Fault>;
  readonly faultsInValue: (value: Plain) => ReadonlyArray<Fault>;
}

const faultsOf = <T, E>(schema: EffectSchema.Codec<T, E>) => {
  const { validate } = EffectSchema.toStandardSchemaV1(schema, {
    parseOptions: { errors: "all" },
  })["~standard"];

  return (input: Json | Plain): ReadonlyArray<Fault> => {
    const { issues = [] } = parse(looseObject({ issues: optional(faults) }), validate(input));

    return issues;
  };
};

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
    faultsInJson: faultsOf(schema),
    faultsInValue: faultsOf(EffectSchema.toType(schema)),
  };
};

export const effects: ReadonlyMap<string, InEffect> = new Map([
  ["Edit", inEffect(Edit)],
  ["EditContent", inEffect(EditContent)],
  ["Entry", inEffect(Entry)],
  ["SnapshotPart", inEffect(SnapshotPart)],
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
const thorough = new Ajv2020({ strict: true, allowMatchingProperties: true, allErrors: true });

ajv.addSchema(document, "v1");

thorough.addSchema(document, "v1");

const validatorOf = (from: Ajv2020, name: string) => {
  const validate = from.getSchema(`v1#/$defs/${name}`);

  if (validate === undefined) {
    throw new Error(`no JSON Schema ${name}`);
  }

  return validate;
};

/** What a validator says that knows nothing about us. */
export const jsonSchemaTakes = (name: string, json: Json): boolean =>
  validatorOf(ajv, name)(json) === true;

export const pathsInJsonSchema = (name: string, json: Json): ReadonlyArray<Path> => {
  const validate = validatorOf(thorough, name);
  void validate(json);

  return (validate.errors ?? []).map(({ instancePath }) =>
    instancePath
      .split("/")
      .slice(1)
      .map((key) => (/^\d+$/u.test(key) ? Number(key) : key)),
  );
};
