import { patience } from "./budget.ts";

/** What the host has to set in its pool, because `pg` and Postgres wait for ever without it. */
export function missingTimes(
  connectMs: number | undefined,
  statementMs: number,
): ReadonlyArray<string> {
  return [
    ...(connectMs === undefined || connectMs > 0
      ? []
      : [
          "The pool has no connectionTimeoutMillis. A connection that never opens keeps its place in the pool, and when all places are lost, no canvas of this server saves any more. Set it, for example to 5000",
        ]),
    ...(statementMs > 0 && statementMs < patience.answerMs
      ? []
      : [
          `The pool has a statement_timeout of ${statementMs} ms, and 0 means none. The journal gives up a question after ${patience.answerMs} ms, but Postgres goes on with it. While a standby is away, these pile up until the server takes no more connections. Set it below ${patience.answerMs}, for example to 8000`,
        ]),
  ];
}
