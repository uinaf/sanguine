import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { setImmediate, setTimeout } from "node:timers/promises";
import { openCore } from "@sanguine.build/core";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { readBuilt } from "../../../tools/built.ts";
import { keepWithTimer, openRooms, type Clock } from "../src/rooms.ts";

const chosen = process.env["SANGUINE_CORE"];

const module = await WebAssembly.compile(
  await (chosen === undefined ? readBuilt("core") : readFile(chosen)),
);

const file = process.argv[2];
const initial = Number(process.argv[3]);

if (!file || !Number.isSafeInteger(initial)) {
  throw new Error("Expected a journal and a start time");
}

using database = new DatabaseSync(file);

database.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");

const start = performance.now();

const clock: Clock = {
  now: () => initial + Math.floor(performance.now() - start),
  sleep: (ms, signal) => setTimeout(ms, undefined, { signal }).catch(() => {}),
};

database.function("unixepoch", { varargs: true }, () => (clock.now() + 0.5) / 1000);

const journal = openSqliteJournal(database, randomUUID, { platform: "darwin" });

const rooms = openRooms({
  clock,
  journal,
  claims: keepWithTimer({
    clock,
    journal,
    steady: () => performance.now(),
    address: "second",
    mayLiveAt: () => true,
    newId: randomUUID,
  }),
  clients: { knows: async () => false, remember: async () => {} },
  grantsHolds: true,
  newId: randomUUID,
  newMark: () => randomBytes(8),
  digest: (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest()),
  openCore: () => openCore(module),
  nextTurn: setImmediate,
  report: ({ error }) => {
    throw error;
  },
});

try {
  const answer = await rooms.endAccess(
    "canvas",
    { personId: "ben", by: "owner", endsRuns: true, requestId: new Uint8Array(16).fill(7) },
    "owner_unreachable",
  );

  if (answer.tag !== "stored") {
    throw new Error(answer.tag);
  }

  process.stdout.write(`${answer.history}:${answer.position}`);
} finally {
  await rooms.stop();
}
