import {
  type CheckedFields,
  defineNode as define,
  type FieldSchema,
  type NodeOptions,
  type NodeType,
  type StoredFields,
  type StoredValue,
  type ValuesOf,
  type WithDefaults,
} from "@sanguine.build/core/define";
import { Schema } from "effect";

type Fields = {
  readonly [name: string]: Schema.Codec<StoredValue, StoredValue> | FieldSchema<StoredValue>;
};

type ValueOf<F> =
  F extends FieldSchema<infer Value>
    ? Value
    : F extends Schema.Codec<infer Value, infer _>
      ? Value
      : never;

type Stored<F extends Fields> = {
  readonly [K in keyof F]: FieldSchema<ValueOf<F[K]> & StoredValue>;
};

type Values<F extends Fields> = ValuesOf<Stored<F>>;

type OnlyChecked<F> = {
  readonly [K in keyof F]: F[K] extends Schema.Codec<infer Value, infer Form>
    ? [Value] extends [Form]
      ? F[K]
      : `${K & string} is stored in another form than it is read. Use a schema that only checks.`
    : F[K];
};

function toStored<F extends Fields>(fields: F): Stored<F> & CheckedFields<Stored<F>>;
function toStored(fields: Fields): StoredFields {
  return Object.fromEntries(
    Object.entries(fields).map(([name, schema]) => [
      name,
      "~standard" in schema ? schema : Schema.toStandardSchemaV1(schema),
    ]),
  );
}

/** A kind of node. A field is a Schema of Effect, or a `field` of ours. */
export const defineNode = <
  const Name extends string,
  const F extends Fields,
  Defaulted extends keyof Values<F> = never,
>(
  name: Name,
  options: { readonly fields: F & CheckedFields<F> & OnlyChecked<F> } & NodeOptions<
    Values<F>,
    Defaulted
  >,
): NodeType<Name, Values<F>, WithDefaults<Values<F>, Defaulted>> =>
  define<Name, Stored<F>, Defaulted>(name, { ...options, fields: toStored<F>(options.fields) });
