import { exit } from "../../tools/exit.ts";

export const verdicts = [
  "caught",
  "survived",
  "another message",
  "does not build",
  "too slow",
  "could not run",
] as const;

export type Verdict = { tag: (typeof verdicts)[number]; why: string };

export type Outcome =
  | { tag: "passed" }
  | { tag: "failed"; message: string }
  | { tag: "too slow"; why: string }
  | { tag: "could not run"; why: string };

export function judge(outcome: Outcome, expected: string): Verdict {
  switch (outcome.tag) {
    case "passed": {
      return { tag: "survived", why: "its check still passes" };
    }

    case "failed": {
      return outcome.message.includes(expected)
        ? { tag: "caught", why: expected }
        : {
            tag: "another message",
            why: `expected "${expected}", got:\n${outcome.message.split("\n    at ")[0] ?? ""}`,
          };
    }

    case "too slow":
    case "could not run": {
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
