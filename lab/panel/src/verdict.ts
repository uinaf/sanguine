import { kindOf, type Trouble } from "../../sim/src/verdict.ts";
import type { Film } from "./schemas.ts";

export function verdictOf(troubles: ReadonlyArray<Trouble>): Film["verdict"] {
  const names = [
    ...new Set(
      troubles.map((trouble) =>
        trouble.tag === "broken"
          ? `Broken promise: ${trouble.promise}`
          : `No verdict: ${trouble.tag}`,
      ),
    ),
  ];

  return {
    title: names.length === 0 ? "Every promise was kept" : names.join(". "),
    reasons: troubles.map((trouble) =>
      trouble.tag === "broken"
        ? { expected: trouble.expected, seen: `${kindOf(trouble)}: ${trouble.seen}` }
        : { seen: trouble.seen },
    ),
  };
}
