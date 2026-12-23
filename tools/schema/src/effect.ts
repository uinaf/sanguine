import { isOptional, type Slot, slotsOf } from "./layout.ts";
import {
  type Enum,
  type Field,
  type FieldType,
  MAX_ENUM,
  MAX_NUMBER,
  type Message,
  type Schema,
} from "./model.ts";
import { camel, docs, oneofName } from "./names.ts";

const jsonType = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "boolean";
    case "unsigned":
    case "signed":
    case "enum":
      return "number";
    case "text":
    case "bytes":
      return "string";
    case "message":
      return `${type.name}Json`;
  }
};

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

const enumsOf = (schema: Schema): ReadonlyMap<string, Enum> =>
  new Map(schema.enums.map((found) => [found.name, found]));

/** Says which names the numbers of an enum have, because JSON shows only the numbers. */
const commentOf = (enums: ReadonlyMap<string, Enum>, { comment, type }: Field) => {
  const values = type.kind === "enum" ? (enums.get(type.name)?.values ?? []) : [];

  const names = values
    .filter(({ number }) => type.kind === "enum" && number >= type.min)
    .map(({ name, number }) => `${number} ${camel(name)}`)
    .join(", ");

  const all = [comment, names === "" ? undefined : `${names}.`].filter(
    (text) => text !== undefined,
  );

  return all.length === 0 ? undefined : all.join(" ");
};

const jsonOf = (enums: ReadonlyMap<string, Enum>, message: Message): string => {
  const slots = slotsOf(message);

  const lines = slots.map((slot) => {
    if (slot.kind === "oneof") {
      const { name, comment } = slot.oneof;

      return `${docs(comment, "  ")}  readonly ${camel(name)}: ${oneofName(message.name, name)}Json;`;
    }

    const { field } = slot;
    const type = jsonType(field.type);

    return `${docs(commentOf(enums, field), "  ")}  readonly ${camel(field.name)}${isOptional(field) ? "?" : ""}: ${field.maxCount === undefined ? type : `readonly ${type}[]`};`;
  });

  const unions = slots.flatMap((slot) =>
    slot.kind === "field"
      ? []
      : [
          [
            `export type ${oneofName(message.name, slot.oneof.name)}Json =`,
            ...slot.members.map(
              (member) =>
                `${docs(commentOf(enums, member), "  ")}  | { readonly case: "${camel(member.name)}"; readonly value: ${jsonType(member.type)} }`,
            ),
            '  | { readonly case: "unknown" };\n',
          ].join("\n"),
        ],
  );

  return [
    ...unions,
    `${docs(message.comment)}export interface ${message.name}Json {\n${[...lines, "  readonly unknown?: string;"].join("\n")}\n}\n`,
  ].join("\n");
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

/** A const is ready only after the ones that it uses. */
const inOrder = (schema: Schema): ReadonlyArray<Message> => {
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
  const enums = enumsOf(schema);
  const schemas = inOrder(schema).map(messageSchema).join("\n");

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
    ...helpers
      .filter((name) => new RegExp(`\\b${name}\\b[(,)]`, "u").test(schemas))
      .map((name) => `  ${name},`),
    '} from "../ts/schema.ts";',
    "",
    ...schema.messages.map((message) => jsonOf(enums, message)),
    schemas,
  ].join("\n");
};
