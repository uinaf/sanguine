import { patience } from "./budget.ts";

/** What the host has to set in its pool, because Postgres waits for a lock for ever without it. */
export const lateStatements = (statementMs: number): ReadonlyArray<string> =>
  statementMs > 0 && statementMs < patience.answerMs
    ? []
    : [
        `The pool has a statement_timeout of ${statementMs} ms, and 0 means none. The journal gives up a question after ${patience.answerMs} ms, but Postgres goes on when the question waits for a lock, and each one keeps a connection. Set it below ${patience.answerMs}, for example to 8000`,
      ];
