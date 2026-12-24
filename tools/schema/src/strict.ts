import { slotsOf, wireTypeOf } from "./layout.ts";
import type { Field, Message, Schema } from "./model.ts";
import { camel } from "./names.ts";

const fieldOf = (schema: Schema, { name, number, type, maxCount, encodes, deflated }: Field) => {
  const values =
    type.kind === "enum"
      ? schema.enums.find((found) => found.name === type.name)?.values
      : undefined;

  const facts = {
    name: camel(name),
    wire: wireTypeOf(type),
    ...(maxCount === undefined ? null : { many: true }),
    ...(type.kind === "message" ? { message: type.name } : null),
    ...(encodes === undefined ? null : { message: encodes }),
    ...(deflated ? { deflated } : null),
    ...(values === undefined ? null : { values: values.map((value) => value.number) }),
  };

  return `      [${number}, ${JSON.stringify(facts)}],`;
};

const messageOf = (schema: Schema, message: Message): string => {
  const kinds = slotsOf(message).flatMap((slot) =>
    slot.kind === "oneof"
      ? [{ name: camel(slot.oneof.name), fields: slot.members.map(({ number }) => number) }]
      : [],
  );

  const fields = message.fields.map((field) => fieldOf(schema, field));

  return [
    `  ["${message.name}", {`,
    `    kinds: ${JSON.stringify(kinds)},`,
    fields.length === 0
      ? "    fields: new Map(),"
      : `    fields: new Map([\n${fields.join("\n")}\n    ]),`,
    "  }],",
  ].join("\n");
};

export const strict = (schema: Schema, source: string): string => {
  const own = schema.messages.filter(({ from }) => from === undefined);
  const roots = schema.messages.filter(({ root }) => root !== undefined);
  const base = schema.messages.find(({ from }) => from !== undefined)?.from;

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    "",
    'import { type Known, type Unknown, unknownIn } from "./read.ts";',
    ...(base === undefined ? [] : [`import { messages as ${base} } from "./${base}.ts";`]),
    "",
    "export const messages: ReadonlyMap<string, Known> = new Map<string, Known>([",
    ...(base === undefined ? [] : [`  ...${base},`]),
    ...own.map((message) => messageOf(schema, message)),
    "]);",
    "",
    `export type Root = ${roots.map(({ name }) => `"${name}"`).join(" | ")};`,
    "",
    "/** Every field, kind and enum value in these bytes that the schema does not have. Only for tests. */",
    "export const findUnknown = (root: Root, bytes: Uint8Array): ReadonlyArray<Unknown> =>",
    "  unknownIn(messages, root, bytes);",
    "",
  ].join("\n");
};
