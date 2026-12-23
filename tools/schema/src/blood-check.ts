import { hidesUnknownKind, type Slot, slotsOf } from "./layout.ts";
import type { Field, FieldType, Message, Schema } from "./model.ts";
import { pascal, snake } from "./names.ts";

const describeValue = (type: FieldType, value: string): string[] => {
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

const indent = (lines: readonly string[], depth: number): string[] =>
  lines.map((line) => `${"    ".repeat(depth)}${line}`);

const isOptional = ({ type }: Field): boolean => type.kind === "message" && !type.required;

const describeSlot = (slot: Slot): string[] => {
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
    `priv fn recode_${snake(message.name)}(data: [u8], mut out: std.bytes.Bytes) fails { schema.wire.ReadRefused, schema.wire.WriteRefused } {`,
    `    let message = ${name}.decode(data)?`,
    "    let encoded = message.encode()?",
    "    put_value(mut out, encoded)",
    '    out.push_str(if message.has_unknown() { "u" } else { "-" })',
    hidesUnknownKind(schema, message)
      ? '    out.push_str(if message.has_unknown_kind() { "k" } else { "-" })'
      : '    out.push_str("-")',
    `    describe_${snake(message.name)}(message, mut out)`,
    "}\n",
  ].join("\n");
};

export const rootsOf = (schema: Schema): readonly Message[] =>
  schema.messages.filter(({ root }) => root !== undefined);

export const bloodCheck = (schema: Schema, source: string, version: string): string => {
  const roots = rootsOf(schema);

  return [
    `// Generated from ${source} by tools/schema. Do not edit.`,
    `namespace schemacheck.${version}`,
    "",
    ...schema.messages.map((message) => describe(version, message)),
    ...roots.map((message) => recode(schema, version, message)),
    "/// Roots have the numbers of their order in the schema.",
    "pub fn recode(root: u32, data: [u8], mut out: std.bytes.Bytes) {",
    "    try {",
    "        match root {",
    ...roots.map(
      ({ name }, index) => `            ${index} => recode_${snake(name)}(data, mut out)?,`,
    ),
    "            _ => (),",
    "        }",
    "    } catch {",
    "        schema.wire.ReadRefused { reason, at } => schemacheck.put_read_refused(mut out, schema.wire.ReadRefused { reason, at }),",
    "        schema.wire.WriteRefused { reason, field } => schemacheck.put_write_refused(mut out, schema.wire.WriteRefused { reason, field }),",
    "    }",
    "}\n",
  ]
    .join("\n")
    .replaceAll(/(?<![\w.])(put_hex|put_value)\(/gu, "schemacheck.$1(");
};
