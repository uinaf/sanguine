import type { Encoded } from "@sanguine.build/proto/v1";
import { Option, Schema, SchemaGetter } from "effect";

const utf8 = new TextEncoder();

/** Has the one spelling that an encoder writes. Steps of 1,000 keep a long text off the stack. */
const BASE64 =
  /^(?:[A-Za-z0-9+/]{1000})*(?:[A-Za-z0-9+/]{4}){0,249}(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)?$/u;

const range = (min: number, max: number): string =>
  min === max ? `${max}` : min === 0 ? `at most ${max}` : `${min} to ${max}`;

export const flag: Schema.Codec<boolean> = Schema.Boolean;

export const whole = (min: number, max: number): Schema.Codec<number> =>
  Schema.Number.check(
    Schema.makeFilter(
      (value: number) => Number.isSafeInteger(value) && value >= min && value <= max,
      { expected: `a whole number from ${min} to ${max}` },
    ),
  );

export const text = (min: number, max: number): Schema.Codec<string> =>
  Schema.String.check(
    Schema.makeFilter(
      (value: string) => {
        if (value.length > max || !value.isWellFormed()) {
          return false;
        }

        const size = utf8.encode(value).length;

        return size >= min && size <= max;
      },
      { expected: `text of ${range(min, max)} bytes in UTF-8` },
    ),
  );

const base64 = Schema.String.check(
  Schema.makeFilter((value: string) => BASE64.test(value), { expected: "bytes in base64" }),
);

export const bytes = (min = 0, max = Number.MAX_SAFE_INTEGER): Schema.Codec<Uint8Array, string> =>
  base64.pipe(
    Schema.decodeTo(
      Schema.Uint8Array.check(
        Schema.makeFilter((value: Uint8Array) => value.length >= min && value.length <= max, {
          expected: `${range(min, max)} bytes`,
        }),
      ),
      { decode: SchemaGetter.decodeBase64(), encode: SchemaGetter.encodeBase64() },
    ),
  );

export const list = <T, E>(
  item: Schema.Codec<T, E>,
  max: number,
): Schema.Codec<ReadonlyArray<T>, ReadonlyArray<E>> =>
  Schema.Array(item).check(Schema.isMaxLength(max));

/** JSON leaves the key out. An object may also have it with undefined, as the codec writes it. */
export const maybe = <T, E>(item: Schema.Codec<T, E>) =>
  Schema.optionalKey(item).pipe(
    Schema.decodeTo(Schema.optional(Schema.toType(item)), {
      decode: SchemaGetter.passthrough({ strict: false }),
      encode: SchemaGetter.transformOptional((value: Option.Option<T | undefined>) =>
        Option.filter(value, (found) => found !== undefined),
      ),
    }),
  );

/** Refuses keys that the schema does not have. Effect alone would drop them and say nothing. */
const closed = <const Fields extends Schema.Struct.Fields>(fields: Fields) => {
  const known = new Set(Object.keys(fields));

  return Schema.StructWithRest(Schema.Struct(fields), [
    Schema.Record(
      Schema.String.check(Schema.makeFilter((key: string) => !known.has(key))),
      Schema.Never.annotate({ expected: "no such key" }),
    ),
  ]);
};

export const message = <const Fields extends Schema.Struct.Fields>(name: string, fields: Fields) =>
  closed({ ...fields, unknown: maybe(bytes()) }).annotate({ identifier: name });

export const option = <const Name extends string, T, E>(name: Name, value: Schema.Codec<T, E>) =>
  closed({ case: Schema.Literal(name), value });

export const noOption = closed({ case: Schema.Literal("unknown") });

/** Asks the codec, which also counts what a single field cannot know: all bytes and all items. */
export const fits = <T>(encode: (value: T) => Encoded) =>
  Schema.makeFilter((value: T) => {
    const written = encode(value);

    return (
      written.ok || `the codec refuses it: ${written.refusal.reason} in ${written.refusal.field}`
    );
  });
