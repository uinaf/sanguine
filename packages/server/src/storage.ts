import { randomUUID } from "node:crypto";
import { mkdirSync, statfsSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Storage, Stores } from "@sanguine.build/journal/storage";
import { array, function_, getDotPath, is, object, picklist, safeParse, string } from "valibot";

import { busyMs } from "./budget.ts";
import { Refusal } from "./refusal.ts";

const Busy = object({ errcode: picklist([5, 261, 517]) });

const NoAddress = object({
  cause: object({ errors: array(object({ message: string() })) }),
});

/** Where canvases are saved. A file belongs to one process alone. */
export type Place = { readonly file: string } | { readonly storage: Storage };

type Disk = { readonly sizeBytes: number; readonly freeBytes: number };

const unknownDisk: Disk = { sizeBytes: Infinity, freeBytes: Infinity };

export type Opened = AsyncDisposable &
  Required<Pick<Stores, "journal" | "clients" | "isAlone">> & {
    /** Both numbers are `Infinity` for a journal of an app, and for a file system that does not say. */
    readonly askDisk: () => Disk;
  };

function askDiskOf(file: string): Disk {
  try {
    const { bavail, bsize, blocks } = statfsSync(file);

    return blocks === 0 ? unknownDisk : { sizeBytes: blocks * bsize, freeBytes: bavail * bsize };
  } catch {
    return unknownDisk;
  }
}

function prepare(
  database: DatabaseSync,
  freeBytes: () => number,
): Pick<Opened, "journal" | "clients"> {
  database.exec(`
    PRAGMA busy_timeout = ${busyMs};
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    PRAGMA foreign_keys = ON;
  `);

  const journal = openSqliteJournal(database, randomUUID, { freeBytes });

  database.exec("PRAGMA journal_mode = WAL");

  return { journal, clients: openSqliteClients(database, { freeBytes }) };
}

function openFile(file: string): Opened {
  const opened = new DisposableStack();

  try {
    mkdirSync(dirname(file), { recursive: true });

    const database = opened.adopt(new DatabaseSync(file), (each) => {
      each.close();
    });

    const askDisk = () => askDiskOf(file);

    return {
      ...prepare(database, () => askDisk().freeBytes),
      askDisk,
      isAlone: true,
      [Symbol.asyncDispose]: async () => {
        opened.dispose();
      },
    };
  } catch (error) {
    opened.dispose();

    if (is(Busy, error)) {
      throw new Refusal(
        `Another program has ${file} open. Stop it first, or choose another file with the option "file".`,
        { cause: error },
      );
    }

    throw new Refusal(
      `${file} does not open: ${Error.isError(error) ? error.message : String(error)}.`,
      { cause: error },
    );
  }
}

const call = function_();

const Complete = object({
  journal: object({
    commit: call,
    read: call,
    find: call,
    renew: call,
    claim: call,
    extend: call,
    giveBack: call,
    beginSnapshot: call,
    writePart: call,
    publishSnapshot: call,
    storeVerdict: call,
    removeSnapshot: call,
    allowSnapshots: call,
    deleteLeftover: call,
    listSnapshots: call,
    readPart: call,
  } satisfies Record<keyof Stores["journal"], typeof call>),
  clients: object({ remember: call, knows: call } satisfies Record<
    keyof Stores["clients"],
    typeof call
  >),
});

function checkCalls(name: string, stores: Stores | undefined): Stores {
  const { issues = [] } = safeParse(Complete, stores);

  if (stores === undefined || issues.length > 0) {
    const missing = issues.map((issue) => getDotPath(issue) ?? "journal, clients");

    throw new Refusal(
      `The storage "${name}" cannot keep canvases without ${missing.join(", ")}. Test it with testJournal of @sanguine.build/testing/journal.`,
    );
  }

  return stores;
}

async function openGiven(
  { name, open }: Storage,
  report: (problem: Error) => void,
): Promise<Opened> {
  let given: Stores | undefined;

  try {
    given = await open({ newHistory: randomUUID, report });
  } catch (error) {
    const reasons = is(NoAddress, error) ? error.cause.errors : [error];

    const words = reasons.map((each) => (Error.isError(each) ? each.message : String(each)));

    throw new Refusal(`${name} does not open: ${words.join(", ")}.`, { cause: error });
  }

  await using opened = new AsyncDisposableStack();

  opened.defer(async () => {
    await given?.close?.();
  });

  const { journal, clients, isAlone } = checkCalls(name, given);

  const held = opened.move();

  return {
    ...{ journal, clients, isAlone: isAlone === true },
    askDisk: () => unknownDisk,
    [Symbol.asyncDispose]: () => held.disposeAsync(),
  };
}

export const openStorage = async (
  place: Place,
  report: (problem: Error) => void,
): Promise<Opened> =>
  "storage" in place ? openGiven(place.storage, report) : openFile(place.file);
