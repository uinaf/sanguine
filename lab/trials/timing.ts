import { claimTimes } from "../../packages/journal/src/budget.ts";
import { claims } from "../../packages/room/src/budget.ts";
import { outside } from "../../packages/server/src/budget.ts";

/** Keeps the paths of a trial, with the same waits, but short enough for a test. */
export function fastTrials() {
  claimTimes.lastsMs = 2000;
  claimTimes.goneMs = 100;
  claims.lastsMs = 2000;
  claims.everyMs = 200;
  claims.askMs = 20;
  outside.heldMs = 20;
}
