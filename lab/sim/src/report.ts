import { appendFile } from "node:fs/promises";

import type { PromiseId, Trouble } from "./verdict.ts";

/**
 * `isWhole`: the run did all that it must do, so that silence means that the promise was kept.
 *
 * The result that `lab/guard` reads after a deliberate break. Only the judge can say that the
 * promise is broken. After a crash, a timeout or another broken promise there is no result.
 */
export async function reportVerdict(
  promise: PromiseId,
  troubles: ReadonlyArray<Trouble>,
  isWhole: boolean,
): Promise<void> {
  const file = process.env["GUARD_REPORT"];

  const verdict = troubles.find(
    (trouble) => trouble.tag === "broken" && trouble.promise === promise,
  );

  if (file === undefined || (verdict === undefined && !isWhole)) {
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
