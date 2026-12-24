import { deflateRawSync } from "node:zlib";
import { keyOf } from "../src/layout.ts";
import type { Field, Message, Schema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { wrapped } from "./lists.ts";
import { messageOf } from "./values.ts";

export interface Step {
  readonly from: Message;
  readonly field: Field;
}

/** The message that a field holds, also when it is carried as bytes. */
export const heldBy = ({ type, encodes }: Field): string | undefined =>
  type.kind === "message" ? type.name : encodes;

/** Every way from a root to a message. A message carried as bytes is entered once on each way. */
export const pathsFrom = (
  schema: Schema,
  message: Message,
  steps: ReadonlyArray<Step> = [],
): ReadonlyArray<ReadonlyArray<Step>> => [
  steps,
  ...message.fields.flatMap((field) => {
    const held = heldBy(field);

    return held === undefined || steps.some((step) => step.field === field)
      ? []
      : pathsFrom(schema, messageOf(schema, held), [...steps, { from: message, field }]);
  }),
];

const carried = (field: Field, body: Uint8Array): Uint8Array =>
  wrapped(keyOf(field), field.deflated ? deflateRawSync(body) : body);

const smallField = (schema: Schema, field: Field): Uint8Array => {
  const { type } = field;
  const held = heldBy(field);

  if (held !== undefined) {
    return carried(field, knownBytes(schema, messageOf(schema, held)));
  }

  switch (type.kind) {
    case "text":
    case "bytes":
      return wrapped(keyOf(field), Buffer.alloc(Math.max(type.minBytes, 1), "x"));
    case "flag":
    case "unsigned":
    case "signed":
    case "enum":
    case "message":
      return Uint8Array.of(keyOf(field), 1);
  }
};

/** All fields of a message with one case of each oneof, so that nothing in it is unknown. */
export const knownBytes = (
  schema: Schema,
  message: Message,
  without: ReadonlyArray<Field> = [],
): Uint8Array => {
  const seen = new Set(without.flatMap(({ oneof }) => oneof ?? []));

  return Buffer.concat(
    message.fields.flatMap((field) => {
      if (without.includes(field) || (field.oneof !== undefined && seen.has(field.oneof))) {
        return [];
      }

      if (field.oneof !== undefined) {
        seen.add(field.oneof);
      }

      return [smallField(schema, field)];
    }),
  );
};

/** Puts a message at the end of a path. In a list it is the third item, after two known ones. */
export const around = (schema: Schema, steps: ReadonlyArray<Step>, bytes: Uint8Array): Uint8Array =>
  steps.reduceRight<Uint8Array>(
    (inner, { from, field }) =>
      Buffer.concat([
        knownBytes(schema, from, [field]),
        ...(field.maxCount === undefined
          ? []
          : [smallField(schema, field), smallField(schema, field)]),
        carried(field, inner),
      ]),
    bytes,
  );

export const nameOf = (root: Message, steps: ReadonlyArray<Step>): string =>
  [
    root.name,
    ...steps.map(({ field }) => `${camel(field.name)}${field.maxCount === undefined ? "" : "[2]"}`),
  ].join(".");
