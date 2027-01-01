import { array, instance, is, nullable, number, object, parse } from "valibot";

import { objectPartBytes, objectSpace } from "./budget.ts";
import type { ClaimingJournal, ClientIds, Snapshots } from "./journal.ts";
import { checkNames, checkSnapshotNames } from "./names.ts";
import { type Database, keepFree, type NotStored } from "./sqlite-database.ts";
import { openClients, openJournal } from "./sqlite-statements.ts";

type Value = string | number | null | ArrayBuffer;

/** What the journal needs of the `ctx.storage` of a Durable Object with SQLite. */
export type ObjectStorage = {
  readonly sql: {
    /** Without the pages that are free. */
    readonly databaseSize: number;
    readonly exec: (
      sql: string,
      ...values: Array<string | number | Uint8Array>
    ) => Iterable<Record<string, Value>>;
  };
  readonly transactionSync: <Done>(work: () => Done) => Done;
  readonly get: (key: string) => Promise<string | undefined>;
  readonly put: (key: string, value: string) => Promise<void>;
  readonly sync: () => Promise<void>;
};

const key = "current";

const Blob = instance(ArrayBuffer);
const tooBig = /SQLITE_TOOBIG|too big/iu;

const rowOf = (row: Record<string, Value>) =>
  Object.fromEntries(
    Object.entries(row).map(([name, value]) => [
      name,
      is(Blob, value) ? new Uint8Array(value) : value,
    ]),
  );

function reserveOf(limitBytes: number): number {
  const { leastReserveBytes } = objectSpace;

  if (!Number.isSafeInteger(limitBytes) || limitBytes <= leastReserveBytes) {
    throw new RangeError(
      `an object needs a whole number above ${leastReserveBytes} bytes, not ${limitBytes}`,
    );
  }

  return Math.max(leastReserveBytes, limitBytes / 100);
}

function databaseOf(storage: ObjectStorage, limitBytes: number): Database {
  const { sql } = storage;
  const reserve = reserveOf(limitBytes);

  const inTransaction = <Done>(work: () => Done): Done => storage.transactionSync(work);

  function inOneWrite<Done>(work: () => Done): Done | NotStored {
    try {
      return inTransaction(work);
    } catch (error) {
      return { tag: "failed", reason: tooBig.test(String(error)) ? "too_large" : "unavailable" };
    }
  }

  return {
    prepare: (query) => ({
      get: (...values) => Array.from(sql.exec(query, ...values), rowOf)[0],
      all: (...values) => Array.from(sql.exec(query, ...values), rowOf),
      run: (...values) => {
        Array.from(sql.exec(query, ...values));

        const [row] = sql.exec("SELECT changes() AS changes");

        return { changes: Number(row?.["changes"]) };
      },
      *iterate(...values) {
        for (const row of sql.exec(query, ...values)) {
          yield rowOf(row);
        }
      },
    }),
    exec: (query) => {
      sql.exec(query);
    },
    ...{ inOneWrite, inTransaction, inOneMoment: (work) => work() },
    hasSpaceFor: keepFree(() => limitBytes - sql.databaseSize, reserve),
  };
}

function gatesOf(storage: ObjectStorage) {
  return {
    proveCurrent: async (): Promise<void> => {
      await storage.put(key, crypto.randomUUID());
      await storage.sync();
    },
    write: async <Done>(work: Promise<Done>): Promise<Done> => {
      const done = await work;

      await storage.sync();

      return done;
    },
    step: async <Done>(work: Promise<Done>): Promise<Done | { tag: "unknown" }> => {
      const done = await work;

      try {
        await storage.sync();
      } catch {
        return { tag: "unknown" };
      }

      return done;
    },
    question: async <Done>(ask: () => Promise<Done>): Promise<Done> => {
      await storage.get(key);

      const answer = await ask();

      await storage.sync();

      return answer;
    },
  };
}

/**
 * Creates its tables in the SQLite of this object when they are not there. They are for the journal
 * alone. Open it once in each object, and let nothing else call `transactionSync` around it.
 *
 * It answers only when the disk has what it says (J6). `renew` writes a new value each time, because
 * only a write proves that this instance is still the object (J8). SQLite can skip one that changes
 * nothing. A question asks the platform with `get`, which may answer from memory.
 *
 * `limitBytes` is what Cloudflare gives one object: 1 GB on the Free plan, which is the default, and
 * 10 GB on a paid one. The object cannot ask for it. A little before it, a save and a part of a snapshot are `failed` with `full`.
 */
export function openObjectJournal(
  storage: ObjectStorage,
  newHistory: () => string,
  limitBytes: number = objectSpace.usualBytes,
): ClaimingJournal & Snapshots {
  const journal = openJournal(databaseOf(storage, limitBytes), newHistory, objectPartBytes);
  const { proveCurrent, write, step, question } = gatesOf(storage);

  const gated: ClaimingJournal & Snapshots = {
    claim: (...asked) => write(journal.claim(...asked)),
    extend: (owners) => write(journal.extend(owners)),
    giveBack: (owner, isFree) => write(journal.giveBack(owner, isFree)),
    renew: async (owner) => {
      try {
        await proveCurrent();
      } catch {
        return "lost";
      }

      return journal.renew(owner);
    },
    commit: (batch) => step(journal.commit(batch)),
    read: (from, after) => question(() => journal.read(from, after)),
    find: (from, ids) => question(() => journal.find(from, ids)),
    beginSnapshot: (...given) => step(journal.beginSnapshot(...given)),
    writePart: (part) => step(journal.writePart(part)),
    publishSnapshot: (...given) => step(journal.publishSnapshot(...given)),
    storeVerdict: (...given) => step(journal.storeVerdict(...given)),
    removeSnapshot: (...given) => step(journal.removeSnapshot(...given)),
    allowSnapshots: (...given) => step(journal.allowSnapshots(...given)),
    deleteLeftover: (canvas) => step(journal.deleteLeftover(canvas)),
    listSnapshots: (from) => question(() => journal.listSnapshots(from)),
    readPart: (...asked) => question(() => journal.readPart(...asked)),
  };

  return { ...checkNames(gated), ...checkSnapshotNames(gated) };
}

/** The client ids in the object of a journal that is open, with the same `limitBytes`. */
export function openObjectClients(
  storage: ObjectStorage,
  limitBytes: number = objectSpace.usualBytes,
): ClientIds {
  const clients = openClients(databaseOf(storage, limitBytes));
  const { write, question } = gatesOf(storage);

  return {
    remember: (...given) => write(clients.remember(...given)),
    knows: (...asked) => question(() => clients.knows(...asked)),
  };
}

const Entry = object({ position: number(), entry: Blob });
const Extent = object({ first: nullable(number()), entries: number(), bytes: nullable(number()) });
const eachRead = 100;

type Rewriting = {
  readonly change: (entry: Uint8Array) => Uint8Array | undefined;
  readonly check: () => void;
  readonly longest: { readonly entries: number; readonly bytes: number };
};

/**
 * Changes saved entries in place. Nothing else does that, and it is only for taking content away for
 * good. What `change` or `check` throws leaves everything as it was. It also deletes every snapshot,
 * because they can hold the old content. The caller has to end the room first. Says if it found
 * something, and then the disk has the change.
 */
export async function rewriteLog(
  storage: Pick<ObjectStorage, "sql" | "transactionSync" | "sync">,
  canvas: string,
  { change, check, longest }: Rewriting,
): Promise<boolean> {
  const { sql } = storage;

  const hasFound = storage.transactionSync(() => {
    const [row] = sql.exec(
      `SELECT min(position) AS first, count(*) AS entries, sum(length(entry)) AS bytes
       FROM entry WHERE canvas = ? AND log = ''`,
      canvas,
    );

    const { first, entries, bytes } = parse(Extent, row);

    if (first !== null && first !== 1) {
      throw new Error(`the log starts at ${first}, so the canvas cannot open without a snapshot`);
    }

    if (entries > longest.entries) {
      throw new Error("there are too many entries to open the canvas without a snapshot");
    }

    if (bytes !== null && bytes > longest.bytes) {
      throw new Error("there are too many bytes to open the canvas without a snapshot");
    }

    let changes = 0;

    for (let after = 0; ;) {
      const rows = parse(array(Entry), [
        ...sql.exec(
          "SELECT position, entry FROM entry WHERE canvas = ? AND log = '' AND position > ? ORDER BY position LIMIT ?",
          ...[canvas, after, eachRead],
        ),
      ]);

      for (const { position, entry } of rows) {
        const changed = change(new Uint8Array(entry));

        if (changed !== undefined) {
          changes += 1;
          sql.exec(
            "UPDATE entry SET entry = ? WHERE canvas = ? AND log = '' AND position = ?",
            ...[changed, canvas, position],
          );
        }

        after = position;
      }

      if (rows.length < eachRead) {
        break;
      }
    }

    check();

    const snapshots = [...sql.exec("SELECT name FROM snapshot WHERE canvas = ?", canvas)];

    sql.exec("DELETE FROM snapshot_part WHERE canvas = ?", canvas);
    sql.exec("DELETE FROM snapshot WHERE canvas = ?", canvas);

    return changes > 0 || snapshots.length > 0;
  });

  await storage.sync();

  return hasFound;
}
