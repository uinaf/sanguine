import protobuf from "protobufjs";
import { SchemaError, tokensOf } from "./tokens.ts";
import {
  array,
  boolean,
  type InferOutput,
  instance,
  is,
  minValue,
  nullish,
  number,
  pipe,
  record,
  safeInteger,
  safeParse,
  string,
  union,
  unknown,
} from "valibot";

export const MAX_FIELD_NUMBER = 30;
export const MAX_NUMBER = Number.MAX_SAFE_INTEGER;
const MAX_UINT32 = 0xff_ff_ff_ff;
export const MAX_ENUM = 0x7f_ff_ff_ff;

export type FieldType =
  | { readonly kind: "flag" }
  | {
      readonly kind: "unsigned";
      readonly bits: 32 | 64;
      readonly min: number;
      readonly max: number;
    }
  | { readonly kind: "signed"; readonly max: number }
  | { readonly kind: "text" | "bytes"; readonly minBytes: number; readonly maxBytes: number }
  | {
      readonly kind: "enum";
      readonly name: string;
      readonly from?: string | undefined;
      readonly min: number;
    }
  | {
      readonly kind: "message";
      readonly name: string;
      readonly from?: string | undefined;
      readonly required: boolean;
    };

export interface Field {
  readonly name: string;
  readonly number: number;
  readonly type: FieldType;
  readonly maxCount: number | undefined;
  readonly countsFrom: string | undefined;
  readonly encodes: string | undefined;
  readonly deflated: boolean;
  readonly coreCounts: boolean;
  readonly oneof: string | undefined;
  readonly comment: string | undefined;
}

export interface Oneof {
  readonly name: string;
  readonly comment: string | undefined;
}

export interface Message {
  readonly name: string;
  /** The version of the protocol that has it, if it is not in the file itself. */
  readonly from: string | undefined;
  readonly comment: string | undefined;
  readonly fields: ReadonlyArray<Field>;
  readonly oneofs: ReadonlyArray<Oneof>;
  readonly maxBytes: number | undefined;
  readonly maxSize: number | undefined;
  readonly maxItems: number | undefined;
  readonly maxLevels: number | undefined;
  readonly unknownApart: boolean;
  readonly dropsUnknown: boolean;
  readonly root: { readonly maxBytes: number; readonly maxDepth: number } | undefined;
}

export interface EnumValue {
  readonly name: string;
  readonly number: number;
  readonly comment: string | undefined;
}

export interface Enum {
  readonly name: string;
  readonly from: string | undefined;
  readonly comment: string | undefined;
  readonly values: ReadonlyArray<EnumValue>;
}

export interface Schema {
  readonly package: string;
  readonly imports: ReadonlyArray<string>;
  /** Those of the protocol that an internal file imports come first. */
  readonly messages: ReadonlyArray<Message>;
  readonly enums: ReadonlyArray<Enum>;
}

const refuse = (where: string, why: string): never => {
  throw new SchemaError(`${where}: ${why}`);
};

const FIELD_OPTION = "(sanguine.limits.field)";
const MESSAGE_OPTION = "(sanguine.limits.message)";

const INTERNAL = /^\.?(?:sanguine\.)?core\./u;

const RESERVED_NAMES = new Set([
  "unknown",
  "case",
  "seen",
  "ranges",
  "reader",
  "start",
  "end",
  "key",
  "kept",
]);

const limitSchema = union([boolean(), string(), pipe(number(), safeInteger(), minValue(0))]);

type Limit = InferOutput<typeof limitSchema>;

type Limits = ReadonlyMap<string, Limit>;

const readLimits = (
  where: string,
  owner: protobuf.ReflectionObject,
  option: string,
  allowed: ReadonlyArray<string>,
): Limits => {
  const limits = new Map<string, Limit>();
  const options = safeParse(nullish(array(record(string(), unknown())), []), owner.parsedOptions);

  if (!options.success) {
    return refuse(where, "has options that the parser could not read");
  }

  for (const [name, value] of options.output.flatMap((item) => Object.entries(item))) {
    if (name !== option) {
      return refuse(where, `has the option ${name}, which has no meaning here`);
    }

    const pairs = safeParse(record(string(), unknown()), value);

    if (!pairs.success) {
      return refuse(where, `write ${option} = {name: value}`);
    }

    for (const [limit, amount] of Object.entries(pairs.output)) {
      if (!allowed.includes(limit)) {
        return refuse(where, `the limit ${limit} does not fit its type`);
      }

      if (limits.has(limit)) {
        return refuse(where, `the limit ${limit} is set twice`);
      }

      const parsed = safeParse(limitSchema, amount);

      if (!parsed.success) {
        return refuse(where, `the limit ${limit} is not a whole number, true or a name`);
      }

      limits.set(limit, parsed.output);
    }
  }

  return limits;
};

const numberLimit = (where: string, limits: Limits, name: string): number | undefined => {
  const value = limits.get(name);

  return value === undefined || is(number(), value)
    ? value
    : refuse(where, `${name} must be a number`);
};

const flagLimit = (where: string, limits: Limits, name: string): boolean => {
  const value = limits.get(name);

  return value === undefined || is(boolean(), value)
    ? value === true
    : refuse(where, `${name} must be true or false`);
};

const scalarLimits = (type: string, repeated: boolean): ReadonlyArray<string> => {
  const count = repeated ? ["max_count", "counts_from", "core_counts"] : [];

  if (type === "string" || type === "bytes") {
    return [
      "min_bytes",
      "max_bytes",
      ...count,
      ...(type === "bytes" ? ["encodes", "deflated"] : []),
    ];
  }

  if (type === "uint32" || type === "uint64") {
    return ["min", "max"];
  }

  if (type === "sint64") {
    return ["max"];
  }

  return count;
};

interface Named {
  readonly name: string;
  readonly from: string | undefined;
}

interface Names {
  readonly messages: ReadonlyMap<string, Named>;
  readonly enums: ReadonlyMap<string, Named>;
}

const readType = (
  where: string,
  field: protobuf.Field,
  limits: Limits,
  names: Names,
): FieldType => {
  const { type } = field;

  if (type === "bool") {
    return { kind: "flag" };
  }

  if (type === "sint64") {
    const max = numberLimit(where, limits, "max") ?? MAX_NUMBER;

    return max === 0 ? refuse(where, "max of a signed number is 0") : { kind: "signed", max };
  }

  if (type === "uint32" || type === "uint64") {
    const bits = type === "uint32" ? 32 : 64;
    const widest = bits === 32 ? MAX_UINT32 : MAX_NUMBER;
    const min = numberLimit(where, limits, "min") ?? 0;
    const max = numberLimit(where, limits, "max") ?? widest;

    if (max > widest) {
      return refuse(where, `max is larger than ${type} can hold`);
    }

    if (min > max) {
      return refuse(where, "min is larger than max");
    }

    return { kind: "unsigned", bits, min, max };
  }

  if (type === "string" || type === "bytes") {
    const minBytes = numberLimit(where, limits, "min_bytes") ?? 0;
    const maxBytes = numberLimit(where, limits, "max_bytes");

    if (maxBytes === undefined || maxBytes === 0) {
      return refuse(where, "needs max_bytes");
    }

    if (minBytes > maxBytes) {
      return refuse(where, "min_bytes is larger than max_bytes");
    }

    return { kind: type === "string" ? "text" : "bytes", minBytes, maxBytes };
  }

  const enumeration = names.enums.get(type);

  if (enumeration !== undefined) {
    const min = numberLimit(where, limits, "min") ?? 0;

    return min > 1
      ? refuse(where, "min of an enum is 0 or 1")
      : { kind: "enum", ...enumeration, min };
  }

  const message = names.messages.get(type);

  if (message !== undefined) {
    return { kind: "message", ...message, required: flagLimit(where, limits, "required") };
  }

  return refuse(where, `the type ${type} is not supported`);
};

const comment = (text: string | null | undefined): string | undefined =>
  text === null || text === undefined || text === "" ? undefined : text;

const refuseInternal = (where: string, name: string): void => {
  if (INTERNAL.test(name)) {
    refuse(where, `${name} is internal, so no protocol may refer to it`);
  }
};

const readField = (message: string, field: protobuf.Field, names: Names): Field => {
  const where = `${message}.${field.name}`;
  refuseInternal(where, field.type);

  if (is(instance(protobuf.MapField), field)) {
    return refuse(where, "maps are not supported");
  }

  if (field.options?.["proto3_optional"] === true) {
    return refuse(where, "optional is not supported");
  }

  if (!/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/u.test(field.name)) {
    return refuse(where, "is not snake_case");
  }

  if (RESERVED_NAMES.has(field.name)) {
    return refuse(where, "this name is used by the generated code");
  }

  if (field.id > MAX_FIELD_NUMBER) {
    return refuse(where, `field numbers end at ${MAX_FIELD_NUMBER}`);
  }

  const isMessage = names.messages.has(field.type);
  const isEnum = names.enums.has(field.type);

  const allowed = isMessage
    ? [field.repeated ? "max_count" : "required"]
    : isEnum
      ? ["min"]
      : scalarLimits(field.type, field.repeated);

  const limits = readLimits(where, field, FIELD_OPTION, allowed);
  const type = readType(where, field, limits, names);
  const maxCount = numberLimit(where, limits, "max_count");
  const countsFrom = limits.get("counts_from");
  const encodes = limits.get("encodes");
  const deflated = flagLimit(where, limits, "deflated");
  const coreCounts = flagLimit(where, limits, "core_counts");
  const oneof = field.partOf?.name;

  if (countsFrom !== undefined && !is(string(), countsFrom)) {
    return refuse(where, "counts_from must be the name of a field");
  }

  refuseInternal(where, String(encodes));
  const encoded = names.messages.get(String(encodes));

  if (encodes !== undefined && encoded === undefined) {
    return refuse(where, "encodes must be the name of a message");
  }

  if (deflated && encodes === undefined) {
    return refuse(where, "deflated needs encodes");
  }

  if (field.repeated) {
    if (type.kind !== "message" && type.kind !== "text" && type.kind !== "bytes") {
      return refuse(where, "only messages, strings and bytes can repeat");
    }

    if (maxCount === undefined || maxCount === 0) {
      return refuse(where, "needs max_count");
    }
  }

  if (oneof !== undefined && type.kind === "message" && type.required) {
    return refuse(where, "a member of a oneof cannot be required");
  }

  return {
    name: field.name,
    number: field.id,
    type,
    maxCount,
    countsFrom,
    encodes: encoded?.name,
    deflated,
    coreCounts,
    oneof,
    comment: comment(field.comment),
  };
};

const readMessage = (type: protobuf.Type, names: Names): Message => {
  if (type.nestedArray.length > 0) {
    return refuse(type.name, "nested types are not supported");
  }

  const limits = readLimits(type.name, type, MESSAGE_OPTION, [
    "max_bytes",
    "root",
    "max_depth",
    "max_size",
    "max_items",
    "max_levels",
    "unknown_apart",
    "drops_unknown",
  ]);

  const maxBytes = numberLimit(type.name, limits, "max_bytes");
  const maxDepth = numberLimit(type.name, limits, "max_depth");
  const isRoot = flagLimit(type.name, limits, "root");

  if (isRoot && (maxBytes === undefined || maxDepth === undefined)) {
    return refuse(type.name, "a root needs max_bytes and max_depth");
  }

  if (!isRoot && maxDepth !== undefined) {
    return refuse(type.name, "only a root has max_depth");
  }

  const dropsUnknown = flagLimit(type.name, limits, "drops_unknown");

  if (!isRoot && dropsUnknown) {
    return refuse(type.name, "only a root has drops_unknown");
  }

  const fields = type.fieldsArray
    .map((field) => readField(type.name, field, names))
    .toSorted((left, right) => left.number - right.number);

  for (const { name, countsFrom } of fields) {
    if (countsFrom === undefined) {
      continue;
    }

    const base = fields.find((field) => field.name === countsFrom);

    if (base?.type.kind !== "unsigned" || base.maxCount !== undefined || base.oneof !== undefined) {
      return refuse(`${type.name}.${name}`, `counts_from ${countsFrom} is not a number field`);
    }
  }

  return {
    name: type.name,
    from: undefined,
    comment: comment(type.comment),
    fields,
    oneofs: type.oneofsArray.map(({ name, comment: text }) => ({ name, comment: comment(text) })),
    maxBytes,
    maxSize: numberLimit(type.name, limits, "max_size"),
    maxItems: numberLimit(type.name, limits, "max_items"),
    maxLevels: numberLimit(type.name, limits, "max_levels"),
    unknownApart: flagLimit(type.name, limits, "unknown_apart"),
    dropsUnknown,
    root:
      isRoot && maxBytes !== undefined && maxDepth !== undefined
        ? { maxBytes, maxDepth }
        : undefined,
  };
};

const screaming = (name: string): string =>
  name.replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, "_").toUpperCase();

const readEnum = (type: protobuf.Enum): Enum => {
  const prefix = `${screaming(type.name)}_`;

  const values = Object.entries(type.values).map(([name, number]) => {
    if (!name.startsWith(prefix)) {
      return refuse(`${type.name}.${name}`, `must start with ${prefix}`);
    }

    if (number < 0 || number > MAX_ENUM) {
      return refuse(`${type.name}.${name}`, "is out of range");
    }

    return {
      name: name.slice(prefix.length).toLowerCase(),
      number,
      comment: comment(type.comments[name]),
    };
  });

  const taken = new Set(values.map(({ number }) => number));

  for (let number = 0; number < Math.max(...taken); number += 1) {
    if (!taken.has(number) && !type.isReservedId(number)) {
      return refuse(type.name, `has no value ${number}, so it needs "reserved ${number};"`);
    }
  }

  if (values.find(({ number }) => number === 0)?.name !== "unspecified") {
    return refuse(type.name, `needs ${prefix}UNSPECIFIED = 0`);
  }

  return { name: type.name, from: undefined, comment: comment(type.comment), values };
};

const checkDepth = (messages: ReadonlyArray<Message>): void => {
  const byName = new Map(messages.map((message) => [message.name, message]));
  const reached = new Set<string>();

  const depth = (message: Message, path: ReadonlyArray<string>): number => {
    if (path.includes(message.name)) {
      return refuse(message.name, `contains itself: ${[...path, message.name].join(" > ")}`);
    }

    reached.add(message.name);

    let deepest = 0;

    for (const { type } of message.fields) {
      const child = type.kind === "message" ? byName.get(type.name) : undefined;

      if (child !== undefined) {
        deepest = Math.max(deepest, 1 + depth(child, [...path, message.name]));
      }
    }

    return deepest;
  };

  for (const message of messages) {
    if (message.root === undefined) {
      continue;
    }

    const deepest = depth(message, []);

    if (deepest > message.root.maxDepth) {
      refuse(message.name, `nests ${deepest} deep, more than max_depth ${message.root.maxDepth}`);
    }
  }

  for (const { name } of messages) {
    if (!reached.has(name)) {
      refuse(name, "is not reachable from a root");
    }
  }
};

/** Whether a list is in this message or in one inside it. */
export const holdsItems = (messages: ReadonlyArray<Message>, message: Message): boolean =>
  message.fields.some(({ type, maxCount }) => {
    if (maxCount !== undefined) {
      return true;
    }

    const child =
      type.kind === "message" ? messages.find(({ name }) => name === type.name) : undefined;

    return child !== undefined && holdsItems(messages, child);
  });

const namesFor = (
  own: ReadonlyArray<{ readonly name: string }>,
  prefix: string,
  imported: ReadonlyArray<Named>,
): ReadonlyMap<string, Named> =>
  new Map<string, Named>([
    ...own.map(({ name }) => [name, { name, from: undefined }] as const),
    ...imported.map(({ name, from }) => [`${prefix}.${name}`, { name, from }] as const),
  ]);

/** The protocol that an internal file imports. */
export interface Base {
  readonly version: string;
  readonly schema: Schema;
}

const partsOf = (base: Base | undefined): Pick<Schema, "messages" | "enums"> => ({
  messages: base?.schema.messages.map((message) => ({ ...message, from: base.version })) ?? [],
  enums: base?.schema.enums.map((found) => ({ ...found, from: base.version })) ?? [],
});

const parse = (source: string): protobuf.IParserResult =>
  protobuf.parse(source, new protobuf.Root(), { keepCase: true, alternateCommentMode: true });

const importedBy = ({ imports, weakImports }: protobuf.IParserResult): ReadonlyArray<string> => [
  ...(imports ?? []),
  ...(weakImports ?? []),
];

export const importsOf = (source: string): ReadonlyArray<string> => importedBy(parse(source));

export const readSchema = (source: string, base?: Base): Schema => {
  const [syntax, equals, proto3, end] = tokensOf(source).map(({ text }) => text);

  if (`${syntax}${equals}${proto3}${end}` !== 'syntax="proto3";') {
    refuse("file", "must start with proto3 syntax");
  }

  const parsed = parse(source);

  const packageName = parsed.package ?? refuse("file", "needs a package");

  const namespace = parsed.root.lookup(packageName);

  if (!is(instance(protobuf.Namespace), namespace)) {
    return refuse(packageName, "is empty");
  }

  const types: Array<protobuf.Type> = [];
  const enums: Array<protobuf.Enum> = [];

  for (const item of namespace.nestedArray) {
    if (is(instance(protobuf.Type), item)) {
      types.push(item);
    } else if (is(instance(protobuf.Enum), item)) {
      enums.push(item);
    } else {
      refuse(item.name, "only messages and enums are supported");
    }
  }

  const imported = partsOf(base);

  for (const { name } of [...types, ...enums]) {
    if ([...imported.messages, ...imported.enums].some((found) => found.name === name)) {
      refuse(name, `is already a name in ${base?.version}`);
    }
  }

  const prefix = base?.schema.package ?? "";

  const names = {
    messages: namesFor(types, prefix, imported.messages),
    enums: namesFor(enums, prefix, imported.enums),
  };

  const messages = [...imported.messages, ...types.map((type) => readMessage(type, names))];
  checkDepth(messages);

  for (const message of messages) {
    for (const { name, type, encodes, deflated } of message.fields) {
      if (encodes === undefined) {
        continue;
      }

      const root = messages.find((found) => found.name === encodes)?.root;

      if (root === undefined) {
        return refuse(`${message.name}.${name}`, `encodes ${encodes}, which is not a root`);
      }

      if (!deflated && type.kind === "bytes" && type.maxBytes !== root.maxBytes) {
        refuse(`${message.name}.${name}`, `max_bytes must be ${root.maxBytes}, as in ${encodes}`);
      }
    }

    if (message.maxItems !== undefined && !holdsItems(messages, message)) {
      refuse(message.name, "has max_items but no list");
    }
  }

  return {
    package: packageName,
    imports: importedBy(parsed),
    messages,
    enums: [...imported.enums, ...enums.map(readEnum)],
  };
};
