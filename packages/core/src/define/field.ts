import {
  boolean,
  maxValue,
  minValue,
  number,
  picklist,
  pipe,
  safeInteger,
  type StandardProps,
  string,
} from "valibot";

/** What a canvas can keep in a field. A number is whole. */
export type StoredValue = null | boolean | number | string;

/**
 * The part of [Standard Schema](https://standardschema.dev) that a field needs, so a field can also
 * come from another library. It checks a value at once, and never changes it.
 */
export interface FieldSchema<Output = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: StandardProps<unknown, Output>["validate"];
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined;
  };
}

export type StoredFields = { readonly [name: string]: FieldSchema<StoredValue> };

type ValueOf<Field> = Field extends FieldSchema<infer Output> ? Output : never;

export type ValuesOf<Fields extends StoredFields> = {
  readonly [K in keyof Fields]: ValueOf<Fields[K]>;
};

/** Says why a value does not fit, or `undefined` when it does. */
export function findProblem(
  schema: FieldSchema,
  value: StoredValue | undefined,
): string | undefined {
  const checked = schema["~standard"].validate(value);

  if ("then" in checked) {
    checked.then(undefined, () => undefined);

    return "has a check that takes time or throws an error, and a field must be checked at once";
  }

  if (checked.issues !== undefined) {
    return checked.issues.map(({ message }) => message).join(", ") || "does not fit";
  }

  return Object.is(checked.value, value)
    ? undefined
    : "has a check that changes the value, and a field may only be checked";
}

const lowest = Number.MIN_SAFE_INTEGER;
const highest = Number.MAX_SAFE_INTEGER;

/** The kinds of field that a node can have. */
export const field = {
  string: (): FieldSchema<string> => string("must be a text"),
  whole: ({
    min = lowest,
    max = highest,
  }: { readonly min?: number; readonly max?: number } = {}): FieldSchema<number> =>
    pipe(
      number("must be a whole number"),
      safeInteger("must be a whole number"),
      minValue(min, `must be ${min} or more`),
      maxValue(max, `must be ${max} or less`),
    ),
  boolean: (): FieldSchema<boolean> => boolean("must be true or false"),
  oneOf: <const Values extends readonly [string, ...ReadonlyArray<string>]>(
    ...values: Values
  ): FieldSchema<Values[number]> => picklist(values, `must be one of ${values.join(", ")}`),
  nullable: <Value extends StoredValue>(inner: FieldSchema<Value>): FieldSchema<Value | null> => ({
    "~standard": {
      ...{ version: 1, vendor: "sanguine" },
      validate: (value) => (value === null ? { value } : inner["~standard"].validate(value)),
    },
  }),
};
