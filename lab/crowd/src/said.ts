import { parse } from "valibot";

import { type Made, MadeLine, StartLine } from "./load.ts";

const linesOf = (said: string, word: string): Array<string> =>
  [...said.matchAll(new RegExp(`^${word} (\\{.*\\})$`, "gmu"))].map(([, line = ""]) => line);

/**
 * What the agents inside the server printed, one row for each beginning. An edit that never had an answer
 * stays open. Whatever is told twice gives a row of its own, so it hides nothing and the check finds it.
 */
export function readAgents(said: string): ReadonlyArray<Made> {
  const begun = linesOf(said, "START").map((line): Made => {
    const start = parse(StartLine, JSON.parse(line));

    return { ...start, who: "agent", end: "open", ms: null, sentMs: null };
  });

  const rows = Map.groupBy(begun, ({ mark }) => mark);

  for (const line of linesOf(said, "MADE")) {
    const { mark, end, ms } = parse(MadeLine, JSON.parse(line));
    const mine = rows.get(mark) ?? [];
    const [first] = mine;

    if (first === undefined) {
      throw new Error(`an agent told how the edit ${mark} ended, and never that it began`);
    }

    const waiting = mine.findIndex((each) => each.ms === null);
    const ended = { ...first, end, ms };

    rows.set(mark, waiting < 0 ? [...mine, ended] : mine.with(waiting, ended));
  }

  return [...rows.values()].flat();
}
