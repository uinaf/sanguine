import { writeFile } from "node:fs/promises";

import { type InferOutput, literal, object, string, variant } from "valibot";

export const Result = variant("passed", [
  object({ passed: literal(true), promise: string() }),
  object({ passed: literal(false), promise: string(), expected: string(), got: string() }),
]);

export async function reportResult(result: InferOutput<typeof Result>): Promise<void> {
  const file = process.env["GUARD_REPORT"];

  if (file !== undefined) {
    await writeFile(file, JSON.stringify(result));
  }
}
