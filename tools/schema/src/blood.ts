import {
  apartIn,
  hidesUnknown,
  hidesUnknownKind,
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
  MAX_ENUM,
  MAX_NUMBER,
  type Message,
  type Schema,
} from "./model.ts";
import { oneofName, pascal, snake } from "./names.ts";

const docs = (comment: string | undefined, indent = ""): string =>
  comment === undefined
    ? ""
    : comment
        .split("\n")
        .map((line) => `${indent}/// ${line}\n`)
        .join("");

export const typeName = (type: FieldType, namespace = ""): string => {
  switch (type.kind) {
    case "flag":
      return "bool";
    case "unsigned":
      return type.bits === 32 ? "u32" : "u64";
    case "signed":
      return "i64";
    case "text":
      return "str";
    case "bytes":
      return "Vec<u8>";
    case "enum":
    case "message":
      return `${namespace}${type.name}`;
  }
};

export const isOptional = ({ type, maxCount }: Field): boolean =>
  maxCount === undefined && type.kind === "message" && !type.required;

const fieldTypeName = (field: Field): string => {
  const name = typeName(field.type);

  if (field.maxCount !== undefined) {
    return `Vec<${name}>`;
  }

  return isOptional(field) ? `Option<${name}>` : name;
};

const enumOf = ({ name, comment, values }: Enum): string => {
  const to = values.map((value) => `        .${pascal(value.name)} => ${value.number},`);
  const from = values.map((value) => `        ${value.number} => .${pascal(value.name)},`);

  return `${docs(comment)}@derive(Copy, Eq, Show)
pub enum ${name} {
${values.map((value) => `${docs(value.comment, "    ")}    ${pascal(value.name)}`).join("\n")}
    /// A number that a newer peer sent.
    Other(u32)
}

pub fn ${name}.to_number(value: ${name}) -> u32 {
    match value {
${to.join("\n")}
        .Other(number) => number,
    }
}

pub fn ${name}.from_number(number: u32) -> ${name} {
    match number {
${from.join("\n")}
        other => .Other(other),
    }
}
`;
};

const structOf = (message: Message): string => {
  const slots = slotsOf(message);

  const unions = slots.flatMap((slot) => {
    if (slot.kind === "field") {
      return [];
    }

    const members = slot.members.map(
      (member) =>
        `${docs(member.comment, "    ")}    ${pascal(member.name)}(${typeName(member.type)})`,
    );

    return [
      `@derive(Eq, Show)\npub enum ${oneofName(message.name, slot.oneof.name)} {\n${members.join("\n")}\n    Unknown\n}\n`,
    ];
  });

  const fields = slots.map((slot) =>
    slot.kind === "oneof"
      ? `${docs(slot.oneof.comment, "    ")}    pub ${slot.oneof.name}: ${oneofName(message.name, slot.oneof.name)}`
      : `${docs(slot.field.comment, "    ")}    pub ${slot.field.name}: ${fieldTypeName(slot.field)}`,
  );

  return [
    ...unions,
    `${docs(message.comment)}@derive(Eq, Show)\npub struct ${message.name} {\n${[...fields, "    /// Fields that this schema does not have, as they arrived.", "    pub unknown: Vec<u8> = []"].join("\n")}\n}\n`,
  ].join("\n");
};

const readScalar = (field: Field): string => {
  const { type } = field;

  switch (type.kind) {
    case "flag":
      return "r.unsigned(data, end, 0, 1)? == 1";
    case "unsigned":
      return `r.unsigned(data, end, ${type.min}, ${type.max})?${type.bits === 32 ? ".to_u32()" : ""}`;
    case "signed":
      return `r.signed(data, end, ${type.max})?`;
    case "text":
    case "bytes":
      return `r.${type.kind}(data, end, ${type.minBytes}, ${type.maxBytes})?`;
    case "enum":
      return `${type.name}.from_number(number)`;
    case "message":
      return `read_${snake(type.name)}(data, mut r, stop)?`;
  }
};

const local = (name: string): string => `${name}_`;

const readCase = (schema: Schema, message: Message, field: Field): string => {
  const { type, maxCount, oneof } = field;
  const lines: Array<string> = [];

  if (maxCount === undefined) {
    const group =
      oneof === undefined ? [field] : message.fields.filter((member) => member.oneof === oneof);

    lines.push(`seen = schema.wire.once(seen, ${maskOf(group)}, ${maskOf([field])}, start)?`);
  } else {
    lines.push(`r.room(${local(field.name)}.len(), ${maxCount}, start)?`);
  }

  if (type.kind === "message") {
    lines.push(`let stop = r.message(data, end, ${maxBytesOf(schema, type.name) ?? MAX_NUMBER})?`);
  }

  if (type.kind === "enum") {
    lines.push(`let number = r.unsigned(data, end, ${type.min}, ${MAX_ENUM})?.to_u32()`);
  }

  lines.push(`let value = ${readScalar(field)}`);

  if (maxCount !== undefined) {
    lines.push(`${local(field.name)}.push(move value)`);
  } else if (oneof !== undefined) {
    lines.push(`${local(oneof)} = .${pascal(field.name)}(move value)`);
  } else if (type.kind === "message") {
    lines.push(`${local(field.name)} = .Some(move value)`);
  } else {
    lines.push(`${local(field.name)} = move value`);
  }

  return `            ${keyOf(field)} => {\n${lines.map((line) => `                ${line}`).join("\n")}\n            }`;
};

const initial = (field: Field): string => {
  if (field.maxCount !== undefined) {
    return "[]";
  }

  switch (field.type.kind) {
    case "flag":
      return "false";
    case "unsigned":
    case "signed":
      return "0";
    case "text":
      return '""';
    case "bytes":
      return "[]";
    case "enum":
      return `${field.type.name}.from_number(0)`;
    case "message":
      return ".None";
  }
};

const declare = (message: Message, slot: Slot): string => {
  if (slot.kind === "oneof") {
    const { name } = slot.oneof;

    return `    let ${local(name)}: ${oneofName(message.name, name)} = .Unknown`;
  }

  const { field } = slot;

  const type =
    field.maxCount === undefined && field.type.kind === "message"
      ? `Option<${typeName(field.type)}>`
      : fieldTypeName(field);

  return `    let ${local(field.name)}: ${type} = ${initial(field)}`;
};

const readerOf = (schema: Schema, message: Message): string => {
  const slots = slotsOf(message);
  const must = message.fields.filter(mustAppear);
  const scalars = must.filter(({ type }) => type.kind !== "message");
  const required = must.filter(({ type }) => type.kind === "message");
  const names = slots.map((slot) => (slot.kind === "oneof" ? slot.oneof.name : slot.field.name));

  return [
    `priv fn read_${snake(message.name)}(data: [u8], mut r: schema.wire.Reader, end: u64) -> ${message.name} fails { schema.wire.ReadRefused } {`,
    ...(message.maxItems === undefined ? [] : [`    let kept = r.hold(${message.maxItems})`]),
    ...slots.map((slot) => declare(message, slot)),
    ...(message.fields.some(({ maxCount }) => maxCount === undefined)
      ? ["    let seen: u32 = 0"]
      : []),
    "    let from = r.at",
    "    let newer: u64 = 0",
    "    while r.at < end {",
    "        let start = r.at",
    "        let key = r.key(data, end)?",
    "        match key {",
    ...message.fields.map((field) => readCase(schema, message, field)),
    "            _ => {",
    `                newer = newer + r.skip(data, key, ${maskOf(message.fields)}, start, end)?`,
    "            }",
    "        }",
    "    }",
    ...message.fields.flatMap(({ name, countsFrom }) =>
      countsFrom === undefined
        ? []
        : [`    schema.wire.counted(${local(countsFrom)}, ${local(name)}.len(), end)?`],
    ),
    ...(scalars.length > 0 ? [`    schema.wire.all_seen(seen, ${maskOf(scalars)}, end)?`] : []),
    ...required.map(
      ({ name }) =>
        `    let .Some(${local(name)}) = move ${local(name)} else { fail schema.wire.missing(end) }`,
    ),
    ...(message.maxItems === undefined ? [] : ["    r.release(kept)"]),
    `    ${message.name} { ${[...names.map((name) => `${name}: move ${local(name)}`), `unknown: r.unknown(data, from, end, ${maskOf(message.fields)}, newer)`].join(", ")} }`,
    "}\n",
  ].join("\n");
};

const childOf = (
  schema: Schema,
  name: string,
  key: number,
  value: string,
  where: string,
  suffix: string,
): Array<string> => {
  const max = maxBytesOf(schema, name);
  const write = `write_${snake(name)}(${value}, mut w)?`;

  return [
    `let before${suffix} = w.used()`,
    ...(max === undefined
      ? [write]
      : [`let outer${suffix} = w.narrow(${max}, ${where})`, write, `w.widen(move outer${suffix})`]),
    `w.message(${key}, before${suffix})?`,
  ];
};

const writeValue = (
  schema: Schema,
  message: Message,
  field: Field,
  value: string,
  suffix = "",
): Array<string> => {
  const { type } = field;
  const key = keyOf(field);
  const where = `"${message.name}.${field.name}"`;

  switch (type.kind) {
    case "flag":
      return [`w.flag(${key}, ${value})?`];
    case "unsigned":
      return [
        `w.unsigned(${key}, ${value}${type.bits === 32 ? ".to_u64()" : ""}, ${type.min}, ${type.max}, ${where})?`,
      ];
    case "enum":
      return [
        `let number${suffix} = ${type.name}.to_number(${value}).to_u64()`,
        `w.unsigned(${key}, number${suffix}, ${type.min}, ${MAX_ENUM}, ${where})?`,
      ];
    case "signed":
      return [`w.signed(${key}, ${value}, ${type.max}, ${where})?`];
    case "text":
    case "bytes":
      return [`w.${type.kind}(${key}, ${value}, ${type.minBytes}, ${type.maxBytes}, ${where})?`];
    case "message":
      return childOf(schema, type.name, key, value, where, suffix);
  }
};

const isPresent = ({ type }: Field, value: string): string | undefined => {
  switch (type.kind) {
    case "flag":
      return value;
    case "unsigned":
      return type.min > 0 ? undefined : `${value} != 0`;
    case "enum":
      return type.min > 0 ? undefined : `${type.name}.to_number(${value}) != 0`;
    case "signed":
      return `${value} != 0`;
    case "text":
    case "bytes":
      return type.minBytes > 0 ? undefined : `${value}.len() > 0`;
    case "message":
      return undefined;
  }
};

const block = (head: string, lines: ReadonlyArray<string>, indent: string): Array<string> => [
  `${indent}${head} {`,
  ...lines.map((line) => `${indent}    ${line}`),
  `${indent}}`,
];

const writeSlot = (schema: Schema, message: Message, slot: Slot): Array<string> => {
  if (slot.kind === "oneof") {
    return [
      `    match m.${slot.oneof.name} {`,
      ...slot.members.flatMap((member) =>
        block(
          `.${pascal(member.name)}(value) =>`,
          writeValue(schema, message, member, "value"),
          "        ",
        ),
      ),
      "        .Unknown => ()",
      "    }",
    ];
  }

  const { field } = slot;
  const name = `m.${field.name}`;

  if (field.maxCount !== undefined) {
    const list = `count_${field.name}`;

    return [
      `    let ${list} = ${name}.len()`,
      `    w.count(${list}, ${field.maxCount}, "${message.name}.${field.name}")?`,
      ...block(
        `for index in 0..${list}`,
        writeValue(schema, message, field, `${name}[${list} - 1 - index]`),
        "    ",
      ),
    ];
  }

  if (isOptional(field)) {
    return block(`if ${name} is .Some(value)`, writeValue(schema, message, field, "value"), "    ");
  }

  const present = isPresent(field, name);
  const lines = writeValue(schema, message, field, name, `_${field.name}`);

  return present === undefined
    ? lines.map((line) => `    ${line}`)
    : block(`if ${present}`, lines, "    ");
};

const writerOf = (schema: Schema, message: Message): string =>
  [
    `priv fn write_${snake(message.name)}(m: ${message.name}, mut w: schema.wire.Writer) fails { schema.wire.WriteRefused } {`,
    ...(message.maxItems === undefined
      ? []
      : [`    let kept = w.hold(${message.maxItems}, "${message.name}")`]),
    ...message.fields.flatMap(({ name, countsFrom }) =>
      countsFrom === undefined
        ? []
        : [
            `    schema.wire.followed(m.${countsFrom}, m.${name}.len(), "${message.name}.${name}")?`,
          ],
    ),
    `    w.unknown(m.unknown, ${maskOf(message.fields)}, "${message.name}.unknown")?`,
    ...slotsOf(message)
      .toReversed()
      .flatMap((slot) => writeSlot(schema, message, slot)),
    ...(message.maxItems === undefined ? [] : ["    w.release(move kept)"]),
    "}\n",
  ].join("\n");

const unknownOf = (schema: Schema, message: Message, onlyKinds: boolean): string => {
  const name = onlyKinds ? "has_unknown_kind" : "has_unknown";
  const left = apartIn(schema, message);

  const lines = slotsOf(message).flatMap((slot) => {
    if (slot.kind === "oneof") {
      const members = slot.members.map((member) => {
        const hides = hidesUnknown(schema, member.type, onlyKinds);
        const answer = member.type.kind === "enum" ? "value is .Other(_)" : `value.${name}()`;

        return `        .${pascal(member.name)}(${hides ? "value" : "_"}) => ${hides ? answer : "false"},`;
      });

      return [
        `    let in_${slot.oneof.name} = match m.${slot.oneof.name} {`,
        ...members,
        "        .Unknown => true,",
        "    }",
        `    if in_${slot.oneof.name} { return true }`,
      ];
    }

    const { field } = slot;

    if (!hidesUnknown(schema, field.type, onlyKinds)) {
      return [];
    }

    if (field.maxCount !== undefined) {
      return [
        `    for item in m.${field.name} {`,
        `        if item.${name}() { return true }`,
        "    }",
      ];
    }

    if (field.type.kind === "enum") {
      return [`    if m.${field.name} is .Other(_) { return true }`];
    }

    if (isOptional(field)) {
      return [
        `    if m.${field.name} is .Some(value) {`,
        `        if value.${name}() { return true }`,
        "    }",
      ];
    }

    return [`    if m.${field.name}.${name}() { return true }`];
  });

  return [
    onlyKinds
      ? "/// Whether a oneof or an enum in here has a value that this schema does not have."
      : "/// Whether anything in here is not in this schema: a field, a kind or a number of an enum.",
    ...(left.length === 0 ? [] : [`/// It does not look into ${left.join(" or ")}.`]),
    `pub fn ${message.name}.${name}(m: ${message.name}) -> bool {`,
    ...(onlyKinds ? [] : ["    if m.unknown.len() > 0 { return true }"]),
    ...lines,
    "    false",
    "}\n",
  ].join("\n");
};

const rootOf = ({ name, root, dropsUnknown }: Message): string =>
  root === undefined
    ? ""
    : `const ${snake(name).toUpperCase()}_BYTES: u64 = ${root.maxBytes}

pub fn ${name}.encode(message: ${name}) -> Vec<u8> fails { schema.wire.WriteRefused } {
    let space = schema.wire.Space.new()
    message.encode_into(mut space)?
    space.to_bytes()
}

/// Leaves the bytes in \`space\`, which the next message can use again.
pub fn ${name}.encode_into(message: ${name}, mut space: schema.wire.Space) fails { schema.wire.WriteRefused } {
    let w = schema.wire.Writer.start(mut space, ${snake(name).toUpperCase()}_BYTES, "${name}")
    write_${snake(name)}(message, mut w)?
    (move w).finish(mut space)
}

pub fn ${name}.decode(data: [u8]) -> ${name} fails { schema.wire.ReadRefused } {
    let r = schema.wire.Reader.start(data, ${snake(name).toUpperCase()}_BYTES, ${!dropsUnknown})?
    let end = data.len()
    read_${snake(name)}(data, mut r, end)?
}
`;

const sizesOf = (messages: ReadonlyArray<Message>): string =>
  messages
    .flatMap(({ name, maxSize }) =>
      maxSize === undefined
        ? []
        : [
            `/// Largest size of ${name} by the formula in model/SPEC.md. The core checks it.\npub const MAX_${snake(name).toUpperCase()}_SIZE: u64 = ${maxSize}\n`,
          ],
    )
    .join("\n");

const levelsOf = (messages: ReadonlyArray<Message>): string =>
  messages
    .flatMap(({ name, maxLevels }) =>
      maxLevels === undefined
        ? []
        : [
            `/// Most levels of a tree of ${name}, 1 for one at the top. The core checks it.\npub const MAX_${snake(name).toUpperCase()}_LEVELS: u64 = ${maxLevels}\n`,
          ],
    )
    .join("\n");

const countsOf = (messages: ReadonlyArray<Message>): string =>
  messages
    .flatMap(({ name, fields }) =>
      fields.flatMap((field) =>
        field.coreCounts
          ? [
              `/// Most items in ${name}.${field.name}. The core counts them itself.\npub const MAX_${snake(name).toUpperCase()}_${field.name.toUpperCase()}: u64 = ${field.maxCount}\n`,
            ]
          : [],
      ),
    )
    .join("\n");

/** An internal file gets the namespace of its protocol, so that readers and writers stay private. */
export const blood = (schema: Schema, source: string, version: string): string => {
  const messages = schema.messages.filter(({ from }) => from === undefined);
  const enums = schema.enums.filter(({ from }) => from === undefined);

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    `namespace schema.${version}`,
    "",
    sizesOf(messages),
    ...[levelsOf(messages), countsOf(messages)].filter((text) => text !== ""),
    ...enums.map(enumOf),
    ...messages.map(structOf),
    ...messages.flatMap((message) => [readerOf(schema, message), writerOf(schema, message)]),
    ...messages.flatMap((message) => [
      ...(message.dropsUnknown ? [] : [unknownOf(schema, message, false)]),
      ...(hidesUnknownKind(schema, message) ? [unknownOf(schema, message, true)] : []),
    ]),
    ...messages.map(rootOf).filter((text) => text !== ""),
  ].join("\n");
};
