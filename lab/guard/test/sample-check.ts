import { runMain } from "../../../tools/exit.ts";
import { reportResult } from "../result.ts";
import { cleanUp, multiply, rounds } from "../sample/sample.ts";

const promise = "the-sample-works";

await runMain(async () => {
  let code = 0;

  for (let round = 0; round < rounds(); round += 1) {
    const got = multiply(2, 3);

    code = await reportResult(
      got === 6
        ? { passed: true, promise }
        : { passed: false, promise, expected: "6", got: String(got) },
    );
  }

  return code;
});

cleanUp();
