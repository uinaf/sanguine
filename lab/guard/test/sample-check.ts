import { runMain } from "../../../tools/exit.ts";
import { reportResult } from "../result.ts";
import { multiply } from "../sample/sample.ts";

const promise = "the-sample-works";

await runMain(() => {
  const got = multiply(2, 3);

  return reportResult(
    got === 6
      ? { passed: true, promise }
      : { passed: false, promise, expected: "6", got: String(got) },
  );
});
