import { keyOf, slotsOf } from "../src/layout.ts";
import type { Field, FieldType, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { smallest } from "./spoil.ts";
import { asItems, asPlain, messageOf, type Plain, type PlainValue } from "./values.ts";

const varint = (value: number): Uint8Array => {
  const digits: Array<number> = [];
  let rest = value;

  for (; rest >= 128; rest = Math.floor(rest / 128)) {
    digits.push((rest % 128) + 128);
  }

  return Uint8Array.of(...digits, rest);
};

export const wrapped = (key: number, body: Uint8Array): Uint8Array =>
  Buffer.concat([varint(key), varint(body.length), body]);

const looseField = (schema: Schema, field: Field, value: PlainValue): Uint8Array => {
  const { type } = field;

  switch (type.kind) {
    case "message":
      return wrapped(keyOf(field), loose(schema, messageOf(schema, type.name), asPlain(value)));
    case "text":
    case "bytes":
      return wrapped(keyOf(field), Buffer.alloc(type.minBytes, "x"));
    case "flag":
    case "unsigned":
    case "signed":
    case "enum":
      return Buffer.concat([varint(keyOf(field)), varint(Number(value))]);
  }
};

const loose = (schema: Schema, message: Message, value: Plain): Uint8Array =>
  Buffer.concat(
    slotsOf(message).flatMap((slot) => {
      if (slot.kind === "oneof") {
        const chosen = asPlain(value[camel(slot.oneof.name)]);
        const member = slot.members.find(({ name }) => camel(name) === chosen["case"]);

        return member === undefined ? [] : [looseField(schema, member, chosen["value"])];
      }

      const { field } = slot;
      const found = value[camel(field.name)];

      if (field.maxCount !== undefined) {
        return asItems(found).map((item) => looseField(schema, field, item));
      }

      return found === undefined ? [] : [looseField(schema, field, found)];
    }),
  );

type Build = (inner: Plain) => Plain;

const holding = (schema: Schema, outer: Message, field: Field, inner: Plain): Plain => {
  const value = asPlain(smallest(schema, { kind: "message", name: outer.name, required: true }));

  if (field.oneof !== undefined) {
    return { ...value, [camel(field.oneof)]: { case: camel(field.name), value: inner } };
  }

  return { ...value, [camel(field.name)]: field.maxCount === undefined ? inner : [inner] };
};

export const waysTo = (
  schema: Schema,
  name: string,
): ReadonlyArray<{ readonly root: string; readonly build: Build }> => {
  const target = messageOf(schema, name);
  const isIt = (type: FieldType): boolean => type.kind === "message" && type.name === name;

  return [
    ...(target.root === undefined ? [] : [{ root: name, build: (inner: Plain) => inner }]),
    ...schema.messages.flatMap((outer) =>
      outer.fields
        .filter(({ type }) => isIt(type))
        .flatMap((field) =>
          waysTo(schema, outer.name).map(({ root, build }) => ({
            root,
            build: (inner: Plain) => build(holding(schema, outer, field, inner)),
          })),
        ),
    ),
  ];
};

export interface FullList {
  readonly what: string;
  readonly root: string;
  readonly max: number;
  readonly value: (count: number) => Plain;
  readonly bytes: (count: number) => Uint8Array;
}

/** Every list in every place, except the ones that a page of 4 MiB cannot fill. */
export const listsOf = (schema: Schema): ReadonlyArray<FullList> =>
  schema.messages.flatMap((message) =>
    message.fields.flatMap((field) => {
      const { maxCount } = field;

      if (maxCount === undefined || maxCount > 100_000) {
        return [];
      }

      const item = smallest(schema, field.type);

      return waysTo(schema, message.name).map(({ root, build }) => {
        const value = (count: number): Plain =>
          build({
            ...asPlain(smallest(schema, { kind: "message", name: message.name, required: true })),
            [camel(field.name)]: Array.from({ length: count }, () => item),
          });

        return {
          what: `${message.name}.${field.name}`,
          root,
          max: maxCount,
          value,
          bytes: (count) => loose(schema, messageOf(schema, root), value(count)),
        };
      });
    }),
  );
