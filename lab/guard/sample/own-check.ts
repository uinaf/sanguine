import { runMain } from "../../../tools/exit.ts";
import { reportResult } from "../result.ts";

const promise = "the-sample-works";
const got: number = 6;

await runMain(() =>
  reportResult(
    got === 6
      ? { passed: true, promise }
      : { passed: false, promise, expected: "6", got: String(got) },
  ),
);
