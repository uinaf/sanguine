import {
  apartIn,
  hidesUnknown,
  hidesUnknownKind,
  isOptional,
  keyOf,
  maskOf,
  maxBytesOf,
  mustAppear,
  type Slot,
  slotsOf,
} from "./layout.ts";
import {
  type Enum,
  type Field,
  type FieldType,
  holdsItems,
  MAX_ENUM,
  MAX_NUMBER,
  type Message,
  type Schema,
} from "./model.ts";
import { camel, docs, oneofName } from "./names.ts";

const prefixOf = ({ from }: { readonly from?: string | undefined }): string =>
  from === undefined ? "" : `${from}.`;

const lowerFirst = (name: string): string => name.charAt(0).toLowerCase() + name.slice(1);

const typeName = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "boolean";
    case "unsigned":
    case "signed":
      return "number";
    case "text":
      return "string";
    case "bytes":
      return "Uint8Array";
    case "enum":
    case "message":
      return `${prefixOf(type)}${type.name}`;
  }
};

const fieldTypeName = (field: Field): string =>
  field.maxCount === undefined ? typeName(field.type) : `readonly ${typeName(field.type)}[]`;

const interfaceOf = (message: Message): string => {
  const slots = slotsOf(message);

  const lines = slots.map((slot) => {
    if (slot.kind === "oneof") {
      const { name, comment } = slot.oneof;

      return `${docs(comment, "  ")}  readonly ${camel(name)}: ${oneofName(message.name, name)};`;
    }

    const { field } = slot;
    const optional = isOptional(field);

    return `${docs(field.comment, "  ")}  readonly ${camel(field.name)}${optional ? "?" : ""}: ${fieldTypeName(field)}${optional ? " | undefined" : ""};`;
  });

  const unions = slots.flatMap((slot) => {
    if (slot.kind === "field") {
      return [];
    }

    const members = slot.members.map(
      (member) =>
        `${docs(member.comment, "  ")}  | { readonly case: "${camel(member.name)}"; readonly value: ${typeName(member.type)} }`,
    );

    return [
      `export type ${oneofName(message.name, slot.oneof.name)} =\n${members.join("\n")}\n  | { readonly case: "unknown" };\n`,
    ];
  });

  return [
    ...unions,
    `${docs(message.comment)}export interface ${message.name} {\n${[...lines, "  readonly unknown?: Uint8Array | undefined;"].join("\n")}\n}\n`,
  ].join("\n");
};

const enumOf = ({ name, comment, values }: Enum): string => {
  const taken = values.map(({ number }) => number);
  const numbers = Array.from({ length: Math.max(...taken) + 1 }, (_, number) => number);

  const gaps = numbers
    .filter((number) => !taken.includes(number))
    .map((number) => ` && value !== ${number}`);

  const members = values.map(
    (value) => `${docs(value.comment, "  ")}  ${camel(value.name)}: ${value.number},`,
  );

  return `${docs(comment)}export const ${name} = {\n${members.join("\n")}\n} as const;\n\n/** Also holds numbers that a newer peer sends. */\nexport type ${name} = number;\n\nexport const isKnown${name} = (value: number): value is (typeof ${name})[keyof typeof ${name}] =>\n  Number.isInteger(value) && value >= 0 && value < ${numbers.length}${gaps.join("")};\n`;
};

const readValue = (schema: Schema, field: Field): string => {
  const { type } = field;

  switch (type.kind) {
    case "flag":
      return "reader.unsigned(end, 0, 1) === 1";
    case "unsigned":
      return `reader.unsigned(end, ${type.min}, ${type.max})`;
    case "signed":
      return `reader.signed(end, ${type.max})`;
    case "text":
      return `reader.text(end, ${type.minBytes}, ${type.maxBytes})`;
    case "bytes":
      return `reader.bytes(end, ${type.minBytes}, ${type.maxBytes})`;
    case "enum":
      return `reader.unsigned(end, ${type.min}, ${MAX_ENUM})`;
    case "message":
      return `${prefixOf(type)}read${type.name}(reader, reader.message(end, ${maxBytesOf(schema, type.name) ?? MAX_NUMBER}))`;
  }
};

const initial = ({ kind }: FieldType): string => {
  switch (kind) {
    case "flag":
      return "false";
    case "unsigned":
    case "signed":
    case "enum":
      return "0";
    case "text":
      return '""';
    case "bytes":
      return "NO_BYTES";
    case "message":
      return "undefined";
  }
};

const declare = (message: Message, slot: Slot): string => {
  if (slot.kind === "oneof") {
    return `  let ${camel(slot.oneof.name)}: ${oneofName(message.name, slot.oneof.name)} = UNKNOWN_CASE;`;
  }

  const { field } = slot;
  const name = camel(field.name);

  if (field.maxCount !== undefined) {
    return `  const ${name}: ${typeName(field.type)}[] = [];`;
  }

  const type = typeName(field.type);

  return `  let ${name}: ${type}${field.type.kind === "message" ? " | undefined" : ""} = ${initial(field.type)};`;
};

const readCase = (schema: Schema, message: Message, field: Field): string => {
  const value = readValue(schema, field);
  const name = camel(field.name);
  const head = `      case ${keyOf(field)}:`;

  if (field.maxCount !== undefined) {
    return `${head}\n        reader.room(${name}.length, ${field.maxCount}, start);\n        ${name}.push(${value});\n        break;`;
  }

  const group =
    field.oneof === undefined
      ? [field]
      : message.fields.filter(({ oneof }) => oneof === field.oneof);

  const once = `        seen = reader.once(seen, ${maskOf(group)}, ${maskOf([field])}, start);`;

  const assign =
    field.oneof === undefined
      ? `        ${name} = ${value};`
      : `        ${camel(field.oneof)} = { case: "${name}", value: ${value} };`;

  return `${head}\n${once}\n${assign}\n        break;`;
};

const readerOf = (schema: Schema, message: Message): string => {
  const slots = slotsOf(message);
  const single = message.fields.some(({ maxCount }) => maxCount === undefined);
  const must = message.fields.filter(mustAppear);
  const scalars = must.filter(({ type }) => type.kind !== "message");
  const mask = maskOf(scalars);

  const names = slots.map((slot) =>
    camel(slot.kind === "oneof" ? slot.oneof.name : slot.field.name),
  );

  const counted = message.fields.flatMap(({ name, countsFrom }) =>
    countsFrom === undefined
      ? []
      : [`  reader.counted(${camel(countsFrom)}, ${camel(name)}.length, end);`],
  );

  const checks = [
    ...counted,
    ...(scalars.length > 0
      ? [`  if ((seen & ${mask}) !== ${mask}) return reader.stop("missing", end);`]
      : []),
    ...must
      .filter(({ type }) => type.kind === "message")
      .map(({ name }) => `  if (${camel(name)} === undefined) return reader.stop("missing", end);`),
  ];

  return [
    `const read${message.name} = (reader: Reader, end: number): ${message.name} => {`,
    ...(message.maxItems === undefined ? [] : [`  const kept = reader.hold(${message.maxItems});`]),
    ...slots.map((slot) => declare(message, slot)),
    ...(single ? ["  let seen = 0;"] : []),
    "  let ranges: Ranges | undefined;",
    "",
    "  while (reader.at < end) {",
    "    const start = reader.at;",
    "    const key = reader.key(end);",
    "",
    "    switch (key) {",
    ...message.fields.map((field) => readCase(schema, message, field)),
    "      default:",
    `        reader.skip(key, ${maskOf(message.fields)}, start, end);`,
    "        ranges = reader.keep(ranges, start);",
    "    }",
    "  }",
    "",
    ...checks,
    ...(checks.length > 0 ? [""] : []),
    ...(message.maxItems === undefined ? [] : ["  reader.release(kept);\n"]),
    `  return { ${[...names, "unknown: ranges === undefined ? undefined : reader.joined(ranges)"].join(", ")} };`,
    "};\n",
  ].join("\n");
};

const writeValue = (
  schema: Schema,
  message: Message,
  field: Field,
  value: string,
  indent: string,
): string => {
  const { type } = field;
  const key = keyOf(field);
  const where = `"${message.name}.${camel(field.name)}"`;

  switch (type.kind) {
    case "flag":
      return `${indent}writer.flag(${key}, ${value});`;
    case "unsigned":
      return `${indent}writer.unsigned(${key}, ${value}, ${type.min}, ${type.max}, ${where});`;
    case "enum":
      return `${indent}writer.unsigned(${key}, ${value}, ${type.min}, ${MAX_ENUM}, ${where});`;
    case "signed":
      return `${indent}writer.signed(${key}, ${value}, ${type.max}, ${where});`;
    case "text":
    case "bytes":
      return `${indent}writer.${type.kind}(${key}, ${value}, ${type.minBytes}, ${type.maxBytes}, ${where});`;
    case "message": {
      const max = maxBytesOf(schema, type.name);
      const write = `${indent}${prefixOf(type)}write${type.name}(writer, ${value});`;

      return max === undefined
        ? [
            `${indent}const before = writer.used;`,
            write,
            `${indent}writer.message(${key}, before);`,
          ].join("\n")
        : [
            `${indent}const before = writer.used;`,
            `${indent}const outer = writer.narrow(${max}, "too_long", ${where});`,
            write,
            `${indent}writer.widen(outer);`,
            `${indent}writer.message(${key}, before);`,
          ].join("\n");
    }
  }
};

const isPresent = ({ type }: Field, value: string): string | undefined => {
  switch (type.kind) {
    case "flag":
      return value;
    case "unsigned":
    case "enum":
      return type.min > 0 ? undefined : `${value} !== 0`;
    case "signed":
      return `${value} !== 0`;
    case "text":
    case "bytes":
      return type.minBytes > 0 ? undefined : `${value}.length > 0`;
    case "message":
      return type.required ? undefined : `${value} !== undefined`;
  }
};

const writeSlot = (schema: Schema, message: Message, slot: Slot): string => {
  if (slot.kind === "oneof") {
    const name = `value.${camel(slot.oneof.name)}`;

    const cases = slot.members.map((member) =>
      [
        `    case "${camel(member.name)}": {`,
        writeValue(schema, message, member, `${name}.value`, "      "),
        "      break;",
        "    }",
      ].join("\n"),
    );

    return [
      `  switch (${name}.case) {`,
      ...cases,
      '    case "unknown":',
      "      break;",
      "  }",
    ].join("\n");
  }

  const { field } = slot;
  const name = `value.${camel(field.name)}`;

  if (field.maxCount !== undefined) {
    return [
      `  writer.count(${name}.length, ${field.maxCount}, "${message.name}.${camel(field.name)}");`,
      "",
      `  for (let index = ${name}.length - 1; index >= 0; index -= 1) {`,
      `    const item = ${name}[index];`,
      "",
      "    if (item !== undefined) {",
      writeValue(schema, message, field, "item", "      "),
      "    }",
      "  }",
    ].join("\n");
  }

  const present = isPresent(field, name);

  return present === undefined
    ? `  {\n${writeValue(schema, message, field, name, "    ")}\n  }`
    : `  if (${present}) {\n${writeValue(schema, message, field, name, "    ")}\n  }`;
};

const writerOf = (schema: Schema, message: Message): string =>
  [
    `const write${message.name} = (writer: Writer, value: ${message.name}): void => {`,
    ...(message.maxItems === undefined
      ? []
      : [`  const kept = writer.hold(${message.maxItems}, "${message.name}");`]),
    ...message.fields.flatMap(({ name, countsFrom }) =>
      countsFrom === undefined
        ? []
        : [
            `  writer.counted(value.${camel(countsFrom)}, value.${camel(name)}.length, "${message.name}.${camel(name)}");`,
          ],
    ),
    `  writer.unknown(value.unknown, ${maskOf(message.fields)}, "${message.name}.unknown");`,
    ...slotsOf(message)
      .toReversed()
      .map((slot) => writeSlot(schema, message, slot)),
    ...(message.maxItems === undefined ? [] : ["  writer.release(kept);"]),
    "};\n",
  ].join("\n");

const unknownOf = (schema: Schema, message: Message, onlyKinds: boolean): string => {
  const prefix = onlyKinds ? "hasUnknownKind" : "hasUnknown";

  const testOf = (type: FieldType): string =>
    type.kind === "message" ? `${prefixOf(type)}${prefix}${type.name}` : "";

  const left = apartIn(schema, message);
  const apart = left.length === 0 ? "" : ` It does not look into ${left.join(" or ")}.`;

  const tests = slotsOf(message).flatMap((slot) => {
    if (slot.kind === "oneof") {
      const name = `value.${camel(slot.oneof.name)}`;

      return [
        `${name}.case === "unknown"`,
        ...slot.members.flatMap(({ name: member, type }) => {
          if (!hidesUnknown(schema, type, onlyKinds)) {
            return [];
          }

          const test =
            type.kind === "enum"
              ? `!${prefixOf(type)}isKnown${type.name}(${name}.value)`
              : `${testOf(type)}(${name}.value)`;

          return [`(${name}.case === "${camel(member)}" && ${test})`];
        }),
      ];
    }

    const { field } = slot;
    const name = `value.${camel(field.name)}`;

    if (!hidesUnknown(schema, field.type, onlyKinds)) {
      return [];
    }

    if (field.type.kind === "enum") {
      return [`!${prefixOf(field.type)}isKnown${field.type.name}(${name})`];
    }

    const test = testOf(field.type);

    if (field.maxCount !== undefined) {
      return [`${name}.some(${test})`];
    }

    return [isOptional(field) ? `(${name} !== undefined && ${test}(${name}))` : `${test}(${name})`];
  });

  const all = onlyKinds
    ? tests
    : ["(value.unknown !== undefined && value.unknown.length > 0)", ...tests];

  return [
    ...(message.root === undefined
      ? []
      : [
          onlyKinds
            ? `/** Whether a oneof or an enum in here has a value that this schema does not have.${apart} */`
            : `/** Whether anything in here is not in this schema: a field, a kind or a number of an enum.${apart} */`,
        ]),
    `${message.root === undefined ? "" : "export "}const ${prefix}${message.name} = (value: ${message.name}): boolean =>`,
    `  ${all.join(" ||\n  ")};\n`,
  ].join("\n");
};

const itemsOf = (schema: Schema, message: Message): string => {
  const countOf = ({ type }: Field): string | undefined => {
    const child =
      type.kind === "message" ? schema.messages.find(({ name }) => name === type.name) : undefined;

    return child !== undefined && holdsItems(schema.messages, child)
      ? `${prefixOf(child)}itemsIn${child.name}`
      : undefined;
  };

  const terms = slotsOf(message).flatMap((slot) => {
    if (slot.kind === "oneof") {
      const name = `value.${camel(slot.oneof.name)}`;

      return slot.members.flatMap((member) => {
        const count = countOf(member);

        return count === undefined
          ? []
          : [`(${name}.case === "${camel(member.name)}" ? ${count}(${name}.value) : 0)`];
      });
    }

    const { field } = slot;
    const name = `value.${camel(field.name)}`;
    const count = countOf(field);

    if (field.maxCount !== undefined) {
      return [count === undefined ? `${name}.length` : `total(${name}, ${count})`];
    }

    if (count === undefined) {
      return [];
    }

    return [
      isOptional(field) ? `(${name} === undefined ? 0 : ${count}(${name}))` : `${count}(${name})`,
    ];
  });

  return [
    ...(message.maxItems === undefined
      ? []
      : ["/** How many items this has against the limit in `maxItems`. */"]),
    `${message.maxItems === undefined ? "" : "export "}const itemsIn${message.name} = (value: ${message.name}): number =>`,
    `  ${terms.join(" +\n  ")};\n`,
  ].join("\n");
};

const rootOf = ({ name, root, dropsUnknown }: Message): string =>
  root === undefined
    ? ""
    : [
        `export const encode${name} = (value: ${name}): Encoded =>`,
        `  encode(value, ${root.maxBytes}, "${name}", write${name});\n`,
        `export const decode${name} = (data: Uint8Array): Decoded<${name}> =>`,
        `  decode(data, ${root.maxBytes}, read${name}${dropsUnknown ? ", false" : ""});\n`,
      ].join("\n");

const limitsOf = (messages: ReadonlyArray<Message>): ReadonlyArray<string> => {
  const table = (
    about: string,
    name: string,
    pick: (message: Message) => number | undefined,
  ): ReadonlyArray<string> => {
    const lines = messages.flatMap((message) => {
      const limit = pick(message);

      return limit === undefined ? [] : [`  ${lowerFirst(message.name)}: ${limit},`];
    });

    return lines.length === 0
      ? []
      : [`/** ${about} */\nexport const ${name} = {\n${lines.join("\n")}\n} as const;\n`];
  };

  return [
    ...table(
      "Largest sizes by the formula in model/SPEC.md. The core checks them.",
      "maxSize",
      ({ maxSize }) => maxSize,
    ),
    ...table(
      "Largest encoded sizes. The codec checks them.",
      "maxBytes",
      ({ maxBytes }) => maxBytes,
    ),
    ...table(
      "Most items in all lists of one message, together. The codec checks them.",
      "maxItems",
      ({ maxItems }) => maxItems,
    ),
    ...table(
      "Most levels of a tree, 1 for one at the top. The core checks them.",
      "maxLevels",
      ({ maxLevels }) => maxLevels,
    ),
  ];
};

const codecOf = (schema: Schema): string => {
  const messages = schema.messages.filter(({ from }) => from === undefined);
  const enums = schema.enums.filter(({ from }) => from === undefined);

  return [
    ...limitsOf(messages),
    ...enums.map(enumOf),
    ...messages.map(interfaceOf),
    ...messages.flatMap((message) => [readerOf(schema, message), writerOf(schema, message)]),
    ...messages.flatMap((message) => [
      ...(message.dropsUnknown ? [] : [unknownOf(schema, message, false)]),
      ...(hidesUnknownKind(schema, message) ? [unknownOf(schema, message, true)] : []),
    ]),
    ...messages.flatMap((message) =>
      holdsItems(schema.messages, message) ? [itemsOf(schema, message)] : [],
    ),
    ...messages.map(rootOf).filter((text) => text !== ""),
  ].join("\n");
};

const headOf = (source: string): string =>
  `// Generated from ${source} by tools/schema. Do not edit.`;

const wireNames = [
  "decode",
  "type Decoded",
  "encode",
  "type Encoded",
  "type Ranges",
  "type Reader",
  "total",
  "type Writer",
];

const moduleOf = (
  source: string,
  wire: string,
  more: ReadonlyArray<string>,
  codec: string,
): string =>
  [
    headOf(source),
    "",
    "import {",
    ...wireNames.map((name) => `  ${name},`),
    `} from "${wire}";`,
    ...more,
    "",
    "const NO_BYTES = new Uint8Array(0);",
    'const UNKNOWN_CASE = { case: "unknown" } as const;',
    "",
    codec,
  ].join("\n");

const withParts = (codec: string): string => codec.replaceAll(/^const /gmu, "export const ");

export interface CoreTypeScript {
  /** The messages of the core. They live in the package that uses them, and in no other. */
  readonly core: string;
  /** What `core` needs from the protocol, by name. */
  readonly parts: string;
}

export const typescriptOfCore = (
  schema: Schema,
  source: string,
  version: string,
): CoreTypeScript => {
  const parts = `@sanguine.build/proto/${version}/parts`;
  const codec = withParts(codecOf(schema));

  const used = [...codec.matchAll(new RegExp(`\\b${version}\\.(?<name>\\w+)`, "gu"))].map(
    ({ groups }) => groups?.["name"] ?? "",
  );

  return {
    core: moduleOf(source, parts, [`import * as ${version} from "${parts}";`], codec),
    parts: [
      headOf(source),
      "//",
      "// Not for users: only packages/core imports this, and it can change or go in any release. A part",
      `// has no limit of a whole message. Use @sanguine.build/proto/${version} instead.`,
      "",
      "export {",
      ...[...new Set(used)]
        .toSorted()
        .map((name) => (/^[A-Z]/u.test(name) ? `  type ${name},` : `  ${name},`)),
      `} from "./${version}.messages.ts";`,
      "",
      "export {",
      ...wireNames.map((name) => `  ${name},`),
      '} from "../ts/wire.ts";',
      "",
    ].join("\n"),
  };
};

export interface TypeScript {
  /** The names that others may use. */
  readonly open: string;
  /** Also the readers and writers of parts, for the messages of the core that hold them. */
  readonly whole: string;
}

export const typescript = (schema: Schema, source: string, name: string): TypeScript => {
  const codec = codecOf(schema);

  const names = [...codec.matchAll(/^export (?<kind>\w+) (?<name>\w+)/gmu)].map(({ groups }) => ({
    name: groups?.["name"] ?? "",
    isType: groups?.["kind"] !== "const",
  }));

  const values = new Set(names.flatMap((found) => (found.isType ? [] : [found.name])));

  const open = [
    ...values,
    ...names.flatMap((found) =>
      found.isType && !values.has(found.name) ? [`type ${found.name}`] : [],
    ),
  ];

  return {
    open: [
      headOf(source),
      "",
      'export type { Decoded, Encoded, ReadRefusal, RefusalReason as CodecRefusal, WriteRefusal } from "../ts/wire.ts";',
      "",
      "export {",
      ...open.map((line) => `  ${line},`),
      `} from "./${name}.messages.ts";`,
      "",
    ].join("\n"),
    whole: moduleOf(source, "../ts/wire.ts", [], withParts(codec)),
  };
};
