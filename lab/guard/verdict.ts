import { exit } from "../../tools/exit.ts";
import type { Outcome } from "./check.ts";

export const verdicts = [
  "caught",
  "survived",
  "another reason",
  "does not build",
  "too slow",
  "could not run",
] as const;

export type Verdict = { tag: (typeof verdicts)[number]; why: string };

export function judge(outcome: Outcome): Verdict {
  switch (outcome.tag) {
    case "passed": {
      return { tag: "survived", why: "its check still passes" };
    }

    case "refuted": {
      return { tag: "caught", why: outcome.why };
    }

    case "broke": {
      return { tag: "another reason", why: outcome.why };
    }

    case "too slow": {
      return outcome;
    }
  }
}

export function exitCode(seen: Array<Verdict["tag"]>): number {
  if (seen.length === 0 || seen.includes("could not run")) {
    return exit.couldNotRun;
  }

  return seen.every((tag) => tag === "caught") ? exit.ok : exit.failed;
}
