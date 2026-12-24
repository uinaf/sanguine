import { hidesUnknownKind, type Slot, slotsOf } from "./layout.ts";
import type { Field, FieldType, Message, Schema } from "./model.ts";
import { oneofName, pascal, snake } from "./names.ts";

const describeValue = (type: FieldType, value: string): Array<string> => {
  switch (type.kind) {
    case "flag":
      return [`out.push_str(if ${value} { "f1" } else { "f0" })`];
    case "unsigned":
      return ['out.push_str("n")', `out.push_u64(${value}${type.bits === 32 ? ".to_u64()" : ""})`];
    case "signed":
      return ['out.push_str("n")', `out.push_i64(${value})`];
    case "enum":
      return ['out.push_str("n")', `out.push_u64(${value}.to_number().to_u64())`];
    case "text":
      return ['out.push_str("t")', `put_hex(mut out, ${value})`];
    case "bytes":
      return ['out.push_str("b")', `put_hex(mut out, ${value})`];
    case "message":
      return [`describe_${snake(type.name)}(${value}, mut out)`];
  }
};

const indent = (lines: ReadonlyArray<string>, depth: number): Array<string> =>
  lines.map((line) => `${"    ".repeat(depth)}${line}`);

const isOptional = ({ type }: Field): boolean => type.kind === "message" && !type.required;

const describeSlot = (slot: Slot): Array<string> => {
  if (slot.kind === "oneof") {
    return [
      `    out.push_str("${slot.oneof.name}=")`,
      `    match m.${slot.oneof.name} {`,
      ...slot.members.flatMap((member) => [
        `        .${pascal(member.name)}(value) => {`,
        `            out.push_str("${member.name}:")`,
        ...indent(describeValue(member.type, "value"), 3),
        "        }",
      ]),
      '        .Unknown => out.push_str("?")',
      "    }",
      '    out.push_str(";")',
    ];
  }

  const { field } = slot;
  const name = `m.${field.name}`;
  const lines = [`    out.push_str("${field.name}=")`];

  if (field.maxCount !== undefined) {
    lines.push(
      '    out.push_str("[")',
      `    for item in ${name} {`,
      ...indent(describeValue(field.type, "item"), 2),
      '        out.push_str(",")',
      "    }",
      '    out.push_str("]")',
    );
  } else if (isOptional(field)) {
    lines.push(
      `    if ${name} is .Some(value) {`,
      ...indent(describeValue(field.type, "value"), 2),
      '    } else { out.push_str("-") }',
    );
  } else {
    lines.push(...indent(describeValue(field.type, name), 1));
  }

  return [...lines, '    out.push_str(";")'];
};

const describe = (version: string, message: Message): string =>
  [
    `priv fn describe_${snake(message.name)}(m: schema.${version}.${message.name}, mut out: std.bytes.Bytes) {`,
    '    out.push_str("{")',
    ...slotsOf(message).flatMap(describeSlot),
    '    out.push_str("unknown=b")',
    "    put_hex(mut out, m.unknown)",
    '    out.push_str("}")',
    "}\n",
  ].join("\n");

const recode = (schema: Schema, version: string, message: Message): string => {
  const name = `schema.${version}.${message.name}`;

  return [
    `priv fn recode_${snake(message.name)}(mode: u32, data: [u8], mut out: std.bytes.Bytes) fails { schema.wire.ReadRefused, schema.wire.WriteRefused } {`,
    `    let message = ${name}.decode(data)?`,
    "    if mode == 0 { return put_value(mut out, []) }",
    "    let encoded = message.encode()?",
    "    put_value(mut out, encoded)",
    "    if mode == 1 { return }",
    message.dropsUnknown
      ? '    out.push_str("-")'
      : '    out.push_str(if message.has_unknown() { "u" } else { "-" })',
    hidesUnknownKind(schema, message)
      ? '    out.push_str(if message.has_unknown_kind() { "k" } else { "-" })'
      : '    out.push_str("-")',
    `    describe_${snake(message.name)}(message, mut out)`,
    "}\n",
  ].join("\n");
};

const takeOne = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "schemacheck.take_u32(data, mut at) == 1";
    case "unsigned":
      return `schemacheck.take_u${type.bits}(data, mut at)`;
    case "signed":
      return "schemacheck.take_i64(data, mut at)";
    case "enum":
      return `schema.VERSION.${type.name}.from_number(schemacheck.take_u32(data, mut at))`;
    case "text":
      return "schemacheck.take_text(data, mut at)";
    case "bytes":
      return "schemacheck.take_bytes(data, mut at)";
    case "message":
      return `take_${snake(type.name)}(data, mut at)`;
  }
};

const takeSlot = (message: Message, slot: Slot): Array<string> => {
  if (slot.kind === "oneof") {
    const { name } = slot.oneof;

    return [
      `    let ${name}_: schema.VERSION.${oneofName(message.name, name)} = .Unknown`,
      `    let which_${name} = schemacheck.take_u32(data, mut at)`,
      ...slot.members.flatMap((member, index) => [
        `    if which_${name} == ${index + 1} {`,
        `        let value = ${takeOne(member.type)}`,
        `        ${name}_ = .${pascal(member.name)}(move value)`,
        "    }",
      ]),
    ];
  }

  const { name, type, maxCount } = slot.field;

  if (maxCount !== undefined) {
    return [
      `    let count_${name} = schemacheck.take_u32(data, mut at)`,
      `    let ${name}_: Vec<${bloodType(type)}> = []`,
      `    for _ in 0..count_${name} {`,
      `        let value = ${takeOne(type)}`,
      `        ${name}_.push(move value)`,
      "    }",
    ];
  }

  if (isOptional(slot.field)) {
    return [
      `    let ${name}_: Option<${bloodType(type)}> = .None`,
      "    if schemacheck.take_u32(data, mut at) == 1 {",
      `        let value = ${takeOne(type)}`,
      `        ${name}_ = .Some(move value)`,
      "    }",
    ];
  }

  return [`    let ${name}_ = ${takeOne(type)}`];
};

const bloodType = (type: FieldType): string => {
  switch (type.kind) {
    case "flag":
      return "bool";
    case "unsigned":
      return `u${type.bits}`;
    case "signed":
      return "i64";
    case "text":
      return "str";
    case "bytes":
      return "Vec<u8>";
    case "enum":
    case "message":
      return `schema.VERSION.${type.name}`;
  }
};

const take = (version: string, message: Message): string => {
  const slots = slotsOf(message);
  const names = slots.map((slot) => (slot.kind === "oneof" ? slot.oneof.name : slot.field.name));

  return [
    `priv fn take_${snake(message.name)}(data: [u8], mut at: u64) -> schema.VERSION.${message.name} {`,
    ...slots.flatMap((slot) => takeSlot(message, slot)),
    "    let unknown_ = schemacheck.take_bytes(data, mut at)",
    `    schema.VERSION.${message.name} { ${[...names, "unknown"].map((name) => `${name}: move ${name}_`).join(", ")} }`,
    "}\n",
  ]
    .join("\n")
    .replaceAll("schema.VERSION.", `schema.${version}.`);
};

const encode = (message: Message): string =>
  [
    `priv fn encode_${snake(message.name)}(data: [u8], mut out: std.bytes.Bytes) fails { schema.wire.WriteRefused } {`,
    "    let at: u64 = 0",
    `    let message = take_${snake(message.name)}(data, mut at)`,
    "    let encoded = message.encode()?",
    "    put_value(mut out, encoded)",
    "}\n",
  ].join("\n");

export const rootsOf = (schema: Schema): ReadonlyArray<Message> =>
  schema.messages.filter(({ root }) => root !== undefined);

export const bloodCheck = (schema: Schema, source: string, version: string): string => {
  const roots = rootsOf(schema);

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    `namespace schemacheck.${version}`,
    "",
    ...schema.messages.map((message) => describe(version, message)),
    ...schema.messages.map((message) => take(version, message)),
    ...roots.map((message) => recode(schema, version, message)),
    ...roots.map(encode),
    "/// The bytes that one message takes in a list, without what it points to.",
    "pub fn size_of(message: u32) -> u64 {",
    "    match message {",
    ...schema.messages.map(
      ({ name }, index) => `        ${index} => std.mem.size_of<schema.${version}.${name}>(),`,
    ),
    "        _ => 0,",
    "    }",
    "}\n",
    "/// Roots have the numbers of their order in the schema.",
    "pub fn recode(root: u32, mode: u32, data: [u8], mut out: std.bytes.Bytes) {",
    "    try {",
    "        match root {",
    ...roots.map(
      ({ name }, index) => `            ${index} => recode_${snake(name)}(mode, data, mut out)?,`,
    ),
    "            _ => (),",
    "        }",
    "    } catch {",
    "        schema.wire.ReadRefused { reason, at } => schemacheck.put_read_refused(mut out, schema.wire.ReadRefused { reason, at }),",
    "        schema.wire.WriteRefused { reason, field } => schemacheck.put_write_refused(mut out, schema.wire.WriteRefused { reason, field: move field }),",
    "    }",
    "}\n",
    "/// Builds a message that may break the limits, and writes it.",
    "pub fn encode(root: u32, data: [u8], mut out: std.bytes.Bytes) {",
    "    try {",
    "        match root {",
    ...roots.map(
      ({ name }, index) => `            ${index} => encode_${snake(name)}(data, mut out)?,`,
    ),
    "            _ => (),",
    "        }",
    "    } catch {",
    "        schema.wire.WriteRefused { reason, field } => schemacheck.put_write_refused(mut out, schema.wire.WriteRefused { reason, field: move field }),",
    "    }",
    "}\n",
  ]
    .join("\n")
    .replaceAll(/(?<![\w.])(put_hex|put_value)\(/gu, "schemacheck.$1(");
};
