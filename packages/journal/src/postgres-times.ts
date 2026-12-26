import { patience } from "./budget.ts";

/** What the host has to change in its pool, because `pg` and Postgres can wait for ever with it. */
export function missingTimes(
  connectMs: number | undefined,
  statementMs: number,
): ReadonlyArray<string> {
  return [
    ...(connectMs !== undefined && !connectMs
      ? [
          `The pool has connectionTimeoutMillis: ${connectMs}, which means no limit. A connection that never opens keeps its place in the pool, and when all places are lost, no canvas of this server saves any more. Leave it out for 10 seconds, or set it, for example to 5000`,
        ]
      : []),
    ...(statementMs > 0 && statementMs < patience.answerMs
      ? []
      : [
          `The pool has a statement_timeout of ${statementMs} ms, and 0 means none. The journal gives up a question after ${patience.answerMs} ms, but Postgres goes on when the question waits for a lock, and each one keeps a connection. Set it below ${patience.answerMs}, for example to 8000`,
        ]),
  ];
}
