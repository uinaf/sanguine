import { type FieldSchema, findProblem, type StoredValue } from "./field.ts";
import type { AnyNode } from "./node.ts";

const probes: ReadonlyArray<StoredValue> = [
  ...["a", Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, ""],
  "a".repeat(100_000),
];

function problemOf(schema: FieldSchema, value: StoredValue): string | undefined {
  try {
    return findProblem(schema, value);
  } catch {
    return undefined;
  }
}

const rulesOf = (schema: FieldSchema): string => {
  const said = probes.flatMap((value) => problemOf(schema, value) ?? []);

  return [
    [...new Set(said)].join(", ") || "takes any value",
    ...(problemOf(schema, null) === undefined ? ["or null"] : []),
  ].join(" ");
};

/** One line for each field of this type, for somebody who does not have the definition. */
export const describeFields = ({ "~definition": { fields, defaults } }: AnyNode) =>
  [...fields].map(([name, schema]) => ({
    ...{ name, rules: rulesOf(schema), hasDefault: defaults.has(name) },
  }));
