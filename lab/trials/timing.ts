import { claimTimes } from "../../packages/journal/src/budget.ts";
import { claims } from "../../packages/room/src/budget.ts";
import { outside } from "../../packages/server/src/budget.ts";

/** Shortens the waits for the tests alone. A trial with an agent keeps the waits that ship. */
export function fastTrials() {
  if (process.env["TRIALS_FAST"] !== "1") {
    return;
  }

  claimTimes.lastsMs = 2000;
  claimTimes.goneMs = 100;
  claims.lastsMs = 2000;
  claims.everyMs = 200;
  claims.askMs = 20;
  outside.heldMs = 20;
}
