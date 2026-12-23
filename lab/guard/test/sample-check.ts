import { exit, runMain } from "../../../tools/exit.ts";
import { reportResult } from "../result.ts";
import { multiply } from "../sample/sample.ts";

await runMain(async () => {
  const promise = "the-sample-works";
  const got = multiply(2, 3);

  if (got === 6) {
    await reportResult({ passed: true, promise });

    return exit.ok;
  }

  await reportResult({ passed: false, promise, expected: "6", got: String(got) });

  return exit.failed;
});
