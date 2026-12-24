import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";

import { number, object, parse } from "valibot";
import { WebSocket } from "ws";

import { watchCores } from "./allocations.ts";
import { readLoad, settleMemory } from "./load.ts";
import { type Inside, Order } from "./orders.ts";
import { takeTimers } from "./timers.ts";

const cores = watchCores();
const open = new Set<DatabaseSync>();
const Total = object({ rows: number() });

function rowsIn(database: DatabaseSync): number {
  return parse(Total, database.prepare("SELECT total_changes() AS rows").get()).rows;
}

let rowsOfClosed = 0;

const { prototype } = DatabaseSync;
const real = Object.getOwnPropertyDescriptors(prototype);

prototype.exec = function watched(sql) {
  open.add(this);
  real.exec.value?.call(this, sql);
};

prototype.prepare = function watched(...given) {
  open.add(this);

  const statement = real.prepare.value?.apply(this, given);

  if (statement === undefined) {
    throw new Error("node:sqlite has no prepare");
  }

  return statement;
};

prototype.close = function watched() {
  rowsOfClosed += rowsIn(this);
  open.delete(this);
  real.close.value?.call(this);
};

const held: Array<() => void> = [];
let isHolding = false;

WebSocket.prototype.emit = function watched(name: string | symbol, ...given: Array<unknown>) {
  if (!isHolding || name !== "message") {
    return EventEmitter.prototype.emit.call(this, name, ...given);
  }

  held.push(() => {
    EventEmitter.prototype.emit.call(this, name, ...given);
  });

  return true;
};

function hold(next: boolean): void {
  isHolding = next;

  if (!next) {
    for (const deliver of held.splice(0)) {
      deliver();
    }
  }
}

const start = (process.env["BENCH_START"] ?? "").padStart(8, "0");
let ids = 0;

crypto.randomUUID = () => {
  ids += 1;

  return `${start}-0000-4000-8000-${String(ids).padStart(12, "0")}`;
};

syncBuiltinESMExports();

const clock = takeTimers(Date.UTC(2026, 0, 1));

const look = (): Inside => {
  const load = readLoad(cores.memoryKiB());

  return {
    ...cores.look(),
    rows: [...open].reduce((sum, database) => sum + rowsIn(database), rowsOfClosed),
    clockMs: Date.now(),
    nextMs: clock.next(),
    held: held.length,
    load,
  };
};

async function rest(): Promise<void> {
  do {
    await nextTurn();
    await nextTurn();
  } while (process.getActiveResourcesInfo().some((name) => name.startsWith("FSReq")));
}

process.on("message", (message) => {
  const { passMs, collect, hold: next } = parse(Order, message);

  const work = async () => {
    await rest();

    if (next !== undefined) {
      hold(next);
    }

    await clock.pass(passMs, rest);
    await rest();

    if (collect) {
      settleMemory();
    }

    process.send?.(look());
  };

  void work();
});

process.channel?.unref();

process.once("exit", () => {
  writeFileSync(process.env["BENCH_LAST"] ?? "", JSON.stringify(look()));
});
