import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";

import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { type InferOutput, instance, number, object, parse, union } from "valibot";
import { WebSocket } from "ws";

import { watchCores } from "./allocations.ts";
import { readLoad, settleMemory } from "./load.ts";
import { type Inside, Order } from "./orders.ts";
import { takeTimers } from "./timers.ts";

const cores = watchCores();
const open = new Set<DatabaseSync>();
const Total = object({ rows: number() });
const Data = union([instance(ArrayBuffer), instance(Uint8Array)]);

function rowsIn(database: DatabaseSync): number {
  return parse(Total, database.prepare("SELECT total_changes() AS rows").get()).rows;
}

let rowsOfClosed = 0;
let transactions = 0;

const { prototype } = DatabaseSync;
const real = Object.getOwnPropertyDescriptors(prototype);

function watch(database: DatabaseSync): void {
  if (!open.has(database)) {
    open.add(database);
    database.function("unixepoch", { varargs: true }, () => (Date.now() + 0.5) / 1000);
  }
}

prototype.exec = function watched(sql) {
  watch(this);
  transactions += sql.startsWith("BEGIN") ? 1 : 0;
  real.exec.value?.call(this, sql);
};

prototype.prepare = function watched(...given) {
  watch(this);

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

const quietTurns = 20;

const isCounted = process.env["BENCH_HOW"] === "counted";
const held: Array<() => void> = [];
const marks: Array<() => void> = [];
let isHolding = false;
let isGivingMarks = false;
let steps = 0;

async function turns(): Promise<void> {
  do {
    await nextTurn();
    await nextTurn();
  } while (process.getActiveResourcesInfo().some((name) => name.startsWith("FSReq")));
}

async function idle(): Promise<void> {
  for (let quiet = 0; quiet < quietTurns; quiet += 1) {
    const before = steps;

    await turns();
    quiet = steps === before ? quiet : -1;
  }
}

async function giveMarks(): Promise<void> {
  if (isGivingMarks) {
    return;
  }

  isGivingMarks = true;

  while (marks.length > 0) {
    await idle();

    for (const deliver of marks.splice(0)) {
      deliver();
    }
  }

  isGivingMarks = false;
}

function kindOf(data: InferOutput<typeof Data>): string | undefined {
  const message = decodeClientMessage(new Uint8Array(data));

  return message.ok ? message.value.kind.case : undefined;
}

const realSend = Object.getOwnPropertyDescriptors(WebSocket.prototype).send.value;

if (realSend === undefined) {
  throw new Error("ws has no send");
}

WebSocket.prototype.send = function watched(message: Uint8Array) {
  steps += 1;
  realSend.call(this, message, {});
};

WebSocket.prototype.emit = function watched(name: string | symbol, ...given: Array<unknown>) {
  if (name !== "message") {
    return EventEmitter.prototype.emit.call(this, name, ...given);
  }

  const deliver = () => {
    steps += 1;
    EventEmitter.prototype.emit.call(this, name, ...given);
  };

  const kind = kindOf(parse(Data, given[0]));

  if (isCounted && kind === "mark") {
    marks.push(deliver);
    void giveMarks();
  } else if (isHolding && kind === "edit") {
    held.push(deliver);
  } else {
    deliver();
  }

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
    transactions,
    clockMs: Date.now(),
    nextMs: clock.next(),
    held: held.length,
    load,
  };
};

async function rest(): Promise<void> {
  do {
    await turns();
  } while (isGivingMarks);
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
