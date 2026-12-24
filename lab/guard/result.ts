import { appendFile } from "node:fs/promises";

import { type InferOutput, literal, object, string, variant } from "valibot";

import { exit } from "../../tools/exit.ts";

export const Result = variant("passed", [
  object({ passed: literal(true), promise: string() }),
  object({ passed: literal(false), promise: string(), expected: string(), got: string() }),
]);

export async function reportResult(result: InferOutput<typeof Result>): Promise<number> {
  const file = process.env["GUARD_REPORT"];

  if (file !== undefined) {
    await appendFile(file, `${JSON.stringify(result)}\n`);
  }

  return result.passed ? exit.ok : exit.promiseBroken;
}
