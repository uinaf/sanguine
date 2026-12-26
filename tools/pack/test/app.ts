import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn, setTimeout } from "node:timers/promises";

import { type Kept, openClient } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { type Clock, keepWithTimer, openRooms, type Problem } from "@sanguine.build/room";

const wasm = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));
const module = await WebAssembly.compile(await readFile(wasm));
const database = new DatabaseSync("canvas.db");

database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");

const clock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) => setTimeout(ms, undefined, { signal: stopped }).catch(() => {}),
};

const report = (problem: Error | Problem): void => {
  console.error(problem);
};

const known = new Set<string>();

const journal = openSqliteJournal(database, randomUUID);

const rooms = openRooms({
  grantsHolds: true,
  journal,
  claims: keepWithTimer({
    ...{ journal, clock, steady: () => performance.now(), newId: randomUUID },
    ...{ address: "this app", mayLiveAt: () => false },
  }),
  clients: {
    knows: async (_, client) => known.has(client),
    remember: async (_, client) => {
      known.add(client);
    },
  },
  ...{ openCore: () => openCore(module), newId: randomUUID, nextTurn, clock, report },
  newMark: () => crypto.getRandomValues(new Uint8Array(8)),
  digest: (content) => new Uint8Array(createHash("sha256").update(content).digest()),
});

let kept: Kept | undefined;
let changed = Promise.withResolvers<void>();

const client = await openClient(
  {
    ...{ openCore: () => openCore(module), clock, random: Math.random, report },
    newName: () => crypto.getRandomValues(new Uint8Array(16)),
    device: {
      load: async () => kept,
      keep: async (next) => {
        kept = next;
      },
    },
    connect: ({ opened, received, closed }) => {
      const { receive, leave } = rooms.join("plan", {
        ...{ sender: { id: "ann" }, send: received, close: closed },
      });

      queueMicrotask(opened);

      return { send: receive, close: leave };
    },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
  },
  () => {
    changed.resolve();
    changed = Promise.withResolvers();
  },
);

const cards = (): Array<string> => [...client.picture().objects.values()].map(({ id }) => id);

while (client.picture().connection !== "live") {
  await changed.promise;
}

const before = cards();

await client.add({
  kind: "changes",
  changes: [
    {
      seenUpTo: 0,
      kind: {
        case: "create",
        value: {
          objectId: `card-${before.length + 1}`,
          type: "card",
          fields: [],
          place: { parentId: "", order: Uint8Array.of(128) },
          point: { x: 0, y: 0 },
        },
      },
    },
  ],
});

while (client.picture().list.some(({ state }) => state === "waiting")) {
  await changed.promise;
}

const states = client.picture().list.map(({ state }) => state);

await client.close();

await rooms.stop();

database.close();

console.log(JSON.stringify({ before, states }));
