import { Buffer } from "node:buffer";

import {
  array,
  instance,
  is,
  object,
  optional,
  parse,
  picklist,
  string,
  strictObject,
  unknown,
} from "valibot";

import { steps } from "../../../testing/src/steps.ts";

const Packed = strictObject({ base64: string() });
const Nothing = strictObject({ nothing: string() });

/** What a test asks of the object: one call of its journal or its clients, or some SQL. */
export const Question = object({
  target: picklist(["journal", "clients", "sql"]),
  call: string(),
  rounds: array(array(unknown())),
  dieAt: optional(picklist(steps)),
});

export type Value =
  | null
  | undefined
  | boolean
  | number
  | string
  | Uint8Array
  | ReadonlyArray<Value>
  | { readonly [name: string]: Value };

const packed = (_: string, value: Value): Value => {
  if (value === undefined) {
    return { nothing: "" };
  }

  return is(instance(Uint8Array), value)
    ? { base64: Buffer.from(value).toString("base64") }
    : value;
};

export const pack = (value: Value): string => JSON.stringify(value, packed);

const unpacked = (_: string, value: Value): Value => {
  if (is(Packed, value)) {
    const around = Buffer.of(7);

    return new Uint8Array(
      Buffer.concat([around, Buffer.from(value.base64, "base64"), around]),
    ).subarray(1, -1);
  }

  if (is(Nothing, value)) {
    return undefined;
  }

  return Array.isArray(value) ? Array.from(value) : value;
};

export const unpack = (text: string) => parse(unknown(), JSON.parse(text, unpacked));
