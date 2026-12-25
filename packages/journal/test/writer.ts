import { DatabaseSync } from "node:sqlite";

import {
  array,
  type InferOutput,
  instance,
  is,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
} from "valibot";

import type { Answer } from "../src/journal.ts";
import { openSqliteJournal } from "../src/sqlite.ts";
import { settings } from "./sqlite-file.ts";
import { type Step, steps } from "./steps.ts";

const Claiming = object({ canvas: string() });

const Order = object({
  batches: array(
    object({
      ...{ canvas: string(), log: string(), history: string(), fence: number() },
      ...{ expectedHead: number(), batchId: string(), entries: array(instance(Uint8Array)) },
      edits: optional(
        array(
          object({
            ...{ madeAt: number(), random: instance(Uint8Array) },
            ...{ position: number(), digest: instance(Uint8Array) },
          }),
        ),
        [],
      ),
    }),
  ),
  step: optional(picklist(steps)),
});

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

const journal = openSqliteJournal(database, () => "a history that nobody asked for");

async function obey({ batches, step }: InferOutput<typeof Order>): Promise<void> {
  const answers: Array<Answer> = [];

  last = step;

  for (const batch of batches) {
    answers.push(await journal.commit(batch));
  }

  process.send?.(answers);
}

process.on("message", (message) => {
  if (is(Claiming, message)) {
    void journal.claim(message.canvas).then((claim) => process.send?.(claim));
  } else {
    void obey(parse(Order, message));
  }
});

process.send?.("ready");
