import { parse } from "valibot";

import { type Made, MadeLine, StartLine } from "./load.ts";

const linesOf = (said: string, word: string): Array<string> =>
  [...said.matchAll(new RegExp(`^${word} (\\{.*\\})$`, "gmu"))].map(([, line = ""]) => line);

/** What the agents inside the server printed. An edit that began and never had an answer stays open. */
export function readAgents(said: string): ReadonlyArray<Made> {
  const made = new Map<number, Made>();

  for (const line of linesOf(said, "START")) {
    const start = parse(StartLine, JSON.parse(line));

    made.set(start.mark, { ...start, who: "agent", end: "open", ms: null, sentMs: 0 });
  }

  for (const line of linesOf(said, "MADE")) {
    const { mark, end, ms } = parse(MadeLine, JSON.parse(line));
    const start = made.get(mark);

    if (start === undefined) {
      throw new Error(`an agent told how the edit ${mark} ended, and never that it began`);
    }

    made.set(mark, { ...start, end, ms });
  }

  return [...made.values()];
}
