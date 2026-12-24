import type { Field, FieldType, Message, Oneof, Schema } from "./model.ts";
import { SchemaError } from "./tokens.ts";

export type Slot =
  | { readonly kind: "field"; readonly field: Field }
  | { readonly kind: "oneof"; readonly oneof: Oneof; readonly members: ReadonlyArray<Field> };

export const slotsOf = (message: Message): ReadonlyArray<Slot> => {
  const slots: Array<Slot> = [];
  const placed = new Set<string>();

  for (const field of message.fields) {
    if (field.oneof === undefined) {
      slots.push({ kind: "field", field });
      continue;
    }

    if (placed.has(field.oneof)) {
      continue;
    }

    placed.add(field.oneof);

    const oneof = message.oneofs.find(({ name }) => name === field.oneof);

    if (oneof === undefined) {
      throw new SchemaError(`${message.name}: lost the oneof ${field.oneof}`);
    }

    slots.push({
      kind: "oneof",
      oneof,
      members: message.fields.filter((member) => member.oneof === field.oneof),
    });
  }

  return slots;
};

const bitOf = ({ number }: Field): number => 2 ** number;

export const maskOf = (fields: ReadonlyArray<Field>): number =>
  fields.reduce((mask, field) => mask + bitOf(field), 0);

export const wireTypeOf = ({ kind }: FieldType): number =>
  kind === "text" || kind === "bytes" || kind === "message" ? 2 : 0;

export const keyOf = (field: Field): number => field.number * 8 + wireTypeOf(field.type);

export const isOptional = ({ type, maxCount }: Field): boolean =>
  maxCount === undefined && type.kind === "message" && !type.required;

export const mustAppear = ({ type, maxCount, oneof }: Field): boolean => {
  if (maxCount !== undefined || oneof !== undefined) {
    return false;
  }

  if (type.kind === "unsigned" || type.kind === "enum") {
    return type.min > 0;
  }

  if (type.kind === "text" || type.kind === "bytes") {
    return type.minBytes > 0;
  }

  return type.kind === "message" && type.required;
};

export const maxBytesOf = (schema: Schema, name: string): number | undefined =>
  schema.messages.find((message) => message.name === name)?.maxBytes;

export const hidesUnknownKind = (schema: Schema, message: Message): boolean =>
  message.oneofs.length > 0 || message.fields.some(({ type }) => hidesUnknown(schema, type, true));

export const hidesUnknown = (schema: Schema, type: FieldType, onlyKinds: boolean): boolean => {
  if (type.kind === "enum") {
    return true;
  }

  if (type.kind !== "message") {
    return false;
  }

  const child = schema.messages.find(({ name }) => name === type.name);

  if (child === undefined || child.unknownApart) {
    return false;
  }

  return !onlyKinds || hidesUnknownKind(schema, child);
};

/** The messages that a look for unknown parts reaches from a message that is asked for them. */
export const lookedInto = (schema: Schema): ReadonlySet<string> => {
  const reached = new Set<string>();

  const reach = (message: Message): void => {
    reached.add(message.name);

    for (const { type } of message.fields) {
      const child =
        type.kind === "message"
          ? schema.messages.find(({ name }) => name === type.name)
          : undefined;

      if (child !== undefined && !reached.has(child.name) && hidesUnknown(schema, type, false)) {
        reach(child);
      }
    }
  };

  for (const message of schema.messages) {
    if (message.root !== undefined && !message.dropsUnknown) {
      reach(message);
    }
  }

  return reached;
};

/** The messages inside this one that a look for unknown parts leaves out. */
export const apartIn = (schema: Schema, message: Message): ReadonlyArray<string> => {
  const found = message.fields.flatMap(({ type }) => {
    const child =
      type.kind === "message" ? schema.messages.find(({ name }) => name === type.name) : undefined;

    if (child === undefined) {
      return [];
    }

    return child.unknownApart ? [child.name] : apartIn(schema, child);
  });

  return [...new Set(found)];
};
