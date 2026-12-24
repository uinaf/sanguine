import { appendFile } from "node:fs/promises";

import type { PromiseId, Trouble } from "./verdict.ts";

/**
 * The result that `lab/guard` reads after a deliberate break. Only the judge can say that the
 * promise is broken. After a crash, a timeout or another broken promise there is no result.
 */
export async function reportVerdict(
  promise: PromiseId,
  troubles: ReadonlyArray<Trouble>,
): Promise<void> {
  const file = process.env["GUARD_REPORT"];

  const verdict = troubles.find(
    (trouble) => trouble.tag === "broken" && trouble.promise === promise,
  );

  if (file === undefined || (verdict === undefined && troubles.length > 0)) {
    return;
  }

  const result =
    verdict?.tag === "broken"
      ? {
          passed: false,
          promise,
          expected: verdict.expected,
          got: `${verdict.what}: ${verdict.seen}`,
        }
      : { passed: true, promise };

  await appendFile(file, `${JSON.stringify(result)}\n`);
}
