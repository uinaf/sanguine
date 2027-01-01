import { reportResult } from "../../lab/guard/result.ts";
import { CouldNotRun, runMain } from "../../tools/exit.ts";
import { openCore } from "./blood.ts";
import { check } from "./check.ts";
import { show } from "./print.ts";
import { verifyRange } from "./verify-range.ts";

await runMain(async () => {
  const [promise = ""] = process.argv.slice(2);

  if (promise === "") {
    throw new CouldNotRun("give a promise");
  }

  const { found, coverage } = await check(openCore, { ...verifyRange, steps: 60, fixed: false });

  if (found === null) {
    if (coverage.inputs === 0) {
      throw new CouldNotRun("the comparison had no input, so it proves nothing");
    }

    return reportResult({ passed: true, promise });
  }

  const { how, where, expected, got } = found.failure;

  if (how === "stops") {
    throw new Error(`the core stopped: ${show(got)}`);
  }

  return reportResult({
    passed: false,
    promise,
    expected: `${where} ${show(expected)}`,
    got: `${where} ${show(got)}`,
  });
});
