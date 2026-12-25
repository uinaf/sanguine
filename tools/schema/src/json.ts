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

const enumsOf = (schema: Schema): ReadonlyMap<string, Enum> =>
  new Map(schema.enums.map((found) => [found.name, found]));

const withValues = (enums: ReadonlyMap<string, Enum>, { comment, type }: Field) => {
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

    return `${docs(withValues(enums, field), "  ")}  readonly ${camel(field.name)}${isOptional(field) ? "?" : ""}: ${field.maxCount === undefined ? type : `readonly ${type}[]`};`;
  });

  const unions = slots.flatMap((slot) =>
    slot.kind === "field"
      ? []
      : [
          [
            `export type ${oneofName(message.name, slot.oneof.name)}Json =`,
            ...slot.members.map(
              (member) =>
                `${docs(withValues(enums, member), "  ")}  | { readonly case: "${camel(member.name)}"; readonly value: ${jsonType(member.type)} }`,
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

/** Every type that describes the JSON of a message, in the order of the schema. */
export const jsonNames = (schema: Schema): ReadonlyArray<string> =>
  schema.messages.flatMap((message) => [
    ...message.oneofs.map(({ name }) => `${oneofName(message.name, name)}Json`),
    `${message.name}Json`,
  ]);

const quoted = (name: string): string => JSON.stringify(camel(name));

const reading = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "(r, json) => r.flag(json)";
    case "unsigned":
      return `(r, json) => r.whole(json, ${type.min}, ${type.max})`;
    case "signed":
      return `(r, json) => r.whole(json, ${-MAX_NUMBER}, ${MAX_NUMBER})`;
    case "enum":
      return `(r, json) => r.whole(json, ${type.min}, ${MAX_ENUM})`;
    case "text":
    case "bytes":
      return `(r, json) => r.${type.kind}(json, ${type.minBytes}, ${type.maxBytes})`;
    case "message":
      return `read${type.name}`;
  }
};

const readingField = (field: Field): string => {
  const item = reading(field.type);

  return field.maxCount === undefined
    ? item
    : `(r, json) => r.list(json, ${field.maxCount}, ${item})`;
};

const nameOf = (slot: Slot): string => (slot.kind === "oneof" ? slot.oneof.name : slot.field.name);

const readerOf = (message: Message): string => {
  const slots = slotsOf(message);

  const unions = slots.flatMap((slot) => {
    if (slot.kind === "field") {
      return [];
    }

    const type = oneofName(message.name, slot.oneof.name);

    return [
      [
        `const read${type} = (r: JsonReader, json: Json): v1.${type} => {`,
        "  const from = r.fields(json);",
        "",
        '  switch (from.get("case")) {',
        ...slot.members.flatMap(({ name, type: held }) => [
          `    case ${quoted(name)}:`,
          '      r.only(from, "case", "value");',
          "",
          `      return { case: ${quoted(name)}, value: r.inside(from, "value", ${reading(held)}) };`,
        ]),
        '    case "unknown":',
        '      r.only(from, "case");',
        "",
        '      return { case: "unknown" };',
        "    default:",
        '      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");',
        "  }",
        "};\n",
      ].join("\n"),
    ];
  });

  const lines = slots.map((slot) => {
    const name = nameOf(slot);

    if (slot.kind === "oneof") {
      return `    ${camel(name)}: r.inside(from, ${quoted(name)}, read${oneofName(message.name, name)}),`;
    }

    const how = isOptional(slot.field) ? "maybe" : "inside";

    return `    ${camel(name)}: r.${how}(from, ${quoted(name)}, ${readingField(slot.field)}),`;
  });

  return [
    ...unions,
    [
      `const read${message.name} = (r: JsonReader, json: Json): v1.${message.name} => {`,
      "  const from = r.fields(json);",
      "",
      `  r.only(from, ${[...slots.map((slot) => quoted(nameOf(slot))), '"unknown"'].join(", ")});`,
      "",
      message.root === undefined ? "  return {" : "  return r.fits({",
      ...lines,
      '    unknown: r.maybe(from, "unknown", readAnyBytes),',
      message.root === undefined ? "  };" : `  }, v1.encode${message.name});`,
      "};\n",
    ].join("\n"),
  ].join("\n");
};

const writing = (type: FieldType, value: string): string =>
  type.kind === "message"
    ? `write${type.name}(${value})`
    : type.kind === "bytes"
      ? `base64(${value})`
      : value;

const writingList = (type: FieldType, value: string): string =>
  type.kind === "message"
    ? `${value}.map(write${type.name})`
    : type.kind === "bytes"
      ? `${value}.map(base64)`
      : value;

const writerOf = (message: Message): string => {
  const slots = slotsOf(message);

  const unions = slots.flatMap((slot) => {
    if (slot.kind === "field") {
      return [];
    }

    const type = oneofName(message.name, slot.oneof.name);

    return [
      [
        `const write${type} = (kind: v1.${type}): ${type}Json => {`,
        "  switch (kind.case) {",
        ...slot.members.flatMap(({ name, type: held }) => [
          `    case ${quoted(name)}:`,
          `      return { case: ${quoted(name)}, value: ${writing(held, "kind.value")} };`,
        ]),
        '    case "unknown":',
        '      return { case: "unknown" };',
        "  }",
        "};\n",
      ].join("\n"),
    ];
  });

  const lines = slots.map((slot) => {
    const name = camel(nameOf(slot));

    if (slot.kind === "oneof") {
      return `  ${name}: write${oneofName(message.name, slot.oneof.name)}(value.${name}),`;
    }

    const { type, maxCount } = slot.field;

    if (maxCount !== undefined) {
      return `  ${name}: ${writingList(type, `value.${name}`)},`;
    }

    return isOptional(slot.field)
      ? `  ...(value.${name} === undefined ? null : { ${name}: ${writing(type, `value.${name}`)} }),`
      : `  ${name}: ${writing(type, `value.${name}`)},`;
  });

  return [
    ...unions,
    [
      `const write${message.name} = (value: v1.${message.name}): ${message.name}Json => ({`,
      ...lines,
      "  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),",
      "});\n",
    ].join("\n"),
  ].join("\n");
};

const rootOf = ({ name }: Message): string =>
  [
    "/** Takes what `JSON.parse` gave. A refusal says why and where. */",
    `export const read${name}Json = (json: Json): ReadJson<v1.${name}> =>`,
    `  readJson(json, read${name});`,
    "",
    `export const write${name}Json = (value: v1.${name}): WrittenJson<${name}Json> =>`,
    `  writeJson(value, write${name}, v1.encode${name});`,
    "",
  ].join("\n");

export const json = (schema: Schema, source: string, version: string): string => {
  const enums = enumsOf(schema);

  const functions = [
    ...schema.messages.map(readerOf),
    ...schema.messages.map(writerOf),
    ...schema.messages.filter(({ root }) => root !== undefined).map(rootOf),
  ].join("\n");

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    "",
    "import {",
    ...["base64", "readAnyBytes", "readJson", "writeJson"].map((name) => `  ${name},`),
    ...["Json", "JsonReader", "ReadJson", "WrittenJson"].map((name) => `  type ${name},`),
    '} from "../ts/json.ts";',
    `import * as v1 from "./${version}.ts";`,
    "",
    "export type {",
    ...["Json", "JsonRefusal", "JsonRefusalReason", "ReadJson", "WrittenJson"].map(
      (name) => `  ${name},`,
    ),
    '} from "../ts/json.ts";',
    "",
    ...schema.messages.map((message) => jsonOf(enums, message)),
    functions,
  ].join("\n");
};
