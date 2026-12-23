import { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { function_ as callable, number, object, parse } from "valibot";

import { watchCores } from "./allocations.ts";
import { type Inside, Order } from "./orders.ts";

const cores = watchCores();
const open = new Set<DatabaseSync>();
const Total = object({ rows: number() });

function rowsIn(database: DatabaseSync): number {
  return parse(Total, database.prepare("SELECT total_changes() AS rows").get()).rows;
}

let rowsOfClosed = 0;

for (const name of ["exec", "prepare", "close"] as const) {
  const real = parse(callable(), Reflect.get(DatabaseSync.prototype, name));

  Object.defineProperty(DatabaseSync.prototype, name, {
    value: function watched(this: DatabaseSync, ...given: Array<unknown>): unknown {
      if (name === "close") {
        rowsOfClosed += rowsIn(this);
        open.delete(this);
      } else {
        open.add(this);
      }

      return Reflect.apply(real, this, given);
    },
  });
}

mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 0, 1) });
syncBuiltinESMExports();

const look = (): Inside => ({
  ...cores.look(),
  rows: [...open].reduce((sum, database) => sum + rowsIn(database), rowsOfClosed),
});

process.on("message", (message) => {
  const { passMs } = parse(Order, message);

  const work = async () => {
    mock.timers.tick(passMs);
    await nextTurn();
    process.send?.(look());
  };

  void work();
});
process.channel?.unref();
process.once("exit", () => {
  writeFileSync(process.env["BENCH_LAST"] ?? "", JSON.stringify(look()));
});
