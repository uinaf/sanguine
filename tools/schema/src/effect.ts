import { isOptional, type Slot, slotsOf } from "./layout.ts";
import { type FieldType, MAX_ENUM, MAX_NUMBER, type Message, type Schema } from "./model.ts";
import { jsonNames } from "./json.ts";
import { camel, docs } from "./names.ts";

const schemaOf = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "flag";
    case "unsigned":
      return `whole(${type.min}, ${type.max})`;
    case "signed":
      return `whole(${-MAX_NUMBER}, ${MAX_NUMBER})`;
    case "enum":
      return `whole(${type.min}, ${MAX_ENUM})`;
    case "text":
    case "bytes":
      return `${type.kind}(${type.minBytes}, ${type.maxBytes})`;
    case "message":
      return type.name;
  }
};

const slotSchema = (slot: Slot): string => {
  if (slot.kind === "oneof") {
    const members = slot.members.map(
      ({ name, type }) => `    option("${camel(name)}", ${schemaOf(type)}),`,
    );

    return `  ${camel(slot.oneof.name)}: Schema.Union([\n${members.join("\n")}\n    noOption,\n  ]),`;
  }

  const { field } = slot;
  const item = schemaOf(field.type);

  const whole =
    field.maxCount === undefined
      ? isOptional(field)
        ? `maybe(${item})`
        : item
      : `list(${item}, ${field.maxCount})`;

  return `  ${camel(field.name)}: ${whole},`;
};

const messageSchema = (message: Message): string => {
  const { name, root } = message;
  const fields = slotsOf(message).map(slotSchema);
  const inner = fields.length === 0 ? "{}" : `{\n${fields.join("\n")}\n}`;
  const struct = `message("${name}", ${inner})`;

  return [
    `${docs(message.comment)}export type ${name} = v1.${name};\n`,
    `${docs(message.comment)}export const ${name}: Schema.Codec<v1.${name}, ${name}Json> = ${root === undefined ? struct : `${struct}.check(fits(v1.encode${name}))`};\n`,
  ].join("\n");
};

const innerFirst = (schema: Schema): ReadonlyArray<Message> => {
  const ordered = new Set<Message>();

  const add = (message: Message): void => {
    for (const { type } of message.fields) {
      const child =
        type.kind === "message"
          ? schema.messages.find(({ name }) => name === type.name)
          : undefined;

      if (child !== undefined && !ordered.has(child)) {
        add(child);
      }
    }

    ordered.add(message);
  };

  for (const message of schema.messages) {
    add(message);
  }

  return [...ordered];
};

export const effect = (schema: Schema, source: string, version: string): string => {
  const schemas = innerFirst(schema).map(messageSchema).join("\n");

  const helpers = [
    "bytes",
    "fits",
    "flag",
    "list",
    "maybe",
    "message",
    "noOption",
    "option",
    "text",
    "whole",
  ];

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    "",
    `import * as v1 from "@sanguine.build/proto/${version}";`,
    'import { Schema } from "effect";',
    "import {",
    ...helpers.flatMap((name) =>
      new RegExp(`\\b${name}\\b[(,)]`, "u").test(schemas) ? [`  ${name},`] : [],
    ),
    '} from "../ts/schema.ts";',
    "",
    "import type {",
    ...schema.messages.map(({ name }) => `  ${name}Json,`),
    `} from "@sanguine.build/proto/${version}/json";`,
    "",
    "export type {",
    ...jsonNames(schema).map((name) => `  ${name},`),
    `} from "@sanguine.build/proto/${version}/json";`,
    "",
    schemas,
  ].join("\n");
};
