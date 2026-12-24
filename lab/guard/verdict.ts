import { exit } from "../../tools/exit.ts";
import type { Outcome } from "./check.ts";
import { findVague, type Values } from "./values.ts";

export const verdicts = [
  "caught",
  "survived",
  "other values",
  "another reason",
  "does not build",
  "too slow",
  "could not run",
] as const;

export type Verdict = { tag: (typeof verdicts)[number]; why: string };

export function judge(outcome: Outcome, wanted: Values): Verdict {
  switch (outcome.tag) {
    case "passed": {
      return { tag: "survived", why: "its check still passes" };
    }

    case "refuted": {
      const { expected, got } = outcome.values;
      const vague = findVague(outcome.values);

      if (vague !== undefined) {
        return { tag: "another reason", why: `${vague}\nExpected: ${expected}\nGot: ${got}` };
      }

      return expected === wanted.expected && got === wanted.got
        ? { tag: "caught", why: got }
        : { tag: "other values", why: `its check failed with\nExpected: ${expected}\nGot: ${got}` };
    }

    case "broke": {
      return { tag: "another reason", why: outcome.why };
    }

    case "could not run":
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
