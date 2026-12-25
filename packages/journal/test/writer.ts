import { DatabaseSync } from "node:sqlite";

import { openSqliteJournal } from "../src/sqlite.ts";
import { serve } from "./serve.ts";
import { settings } from "./sqlite-file.ts";
import type { Step } from "../../testing/src/steps.ts";

let last: Step | undefined;

const reach = (step: Step): void => {
  if (step === last) {
    process.kill(process.pid, "SIGKILL");
  }
};

class Mortal extends DatabaseSync {
  override exec(sql: string): void {
    const isStart = sql.startsWith("BEGIN");
    const isEnd = sql === "COMMIT";

    if (isStart || isEnd) {
      reach(isStart ? "before the lock" : "after the entries");
    }

    super.exec(sql);

    if (isStart || isEnd) {
      reach(isStart ? "with the lock" : "after the commit");
    }
  }
}

const database = new Mortal(process.argv[2] ?? "");

database.exec(settings);

serve(
  openSqliteJournal(database, () => "a history that nobody asked for"),
  (step) => {
    last = step;
  },
);
