import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Storage, Stores } from "@sanguine.build/journal/storage";
import { array, is, object, picklist, string } from "valibot";

import { busyMs } from "./budget.ts";
import { Refusal } from "./refusal.ts";

const Busy = object({ errcode: picklist([5, 261, 517]) });

const NoAddress = object({
  cause: object({ errors: array(object({ message: string() })) }),
});

/** Where canvases are saved. A file belongs to one process alone. */
export type Place = { readonly file: string } | { readonly storage: Storage };

export type Opened = AsyncDisposable & Required<Pick<Stores, "journal" | "clients" | "isAlone">>;

function prepare(database: DatabaseSync): Pick<Opened, "journal" | "clients"> {
  database.exec(`
    PRAGMA busy_timeout = ${busyMs};
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    PRAGMA foreign_keys = ON;
  `);

  const journal = openSqliteJournal(database, randomUUID);

  database.exec("PRAGMA journal_mode = WAL");

  return { journal, clients: openSqliteClients(database) };
}

function openFile(file: string): Opened {
  const opened = new DisposableStack();

  try {
    mkdirSync(dirname(file), { recursive: true });

    const database = opened.adopt(new DatabaseSync(file), (each) => {
      each.close();
    });

    return {
      ...prepare(database),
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

const calls = {
  journal: [
    ...["commit", "read", "find", "renew", "claim", "extend", "giveBack"],
    ...["beginSnapshot", "writePart", "publishSnapshot", "storeVerdict", "removeSnapshot"],
    ...["allowSnapshots", "deleteLeftover", "listSnapshots", "readPart"],
  ],
  clients: ["remember", "knows"],
} as const;

const lackOf = (part: object, names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.filter((name) => typeof Reflect.get(part, name) !== "function");

function checkCalls(name: string, stores: Stores): void {
  for (const part of ["journal", "clients"] as const) {
    const lack = lackOf(stores[part], calls[part]);

    if (lack.length > 0) {
      throw new Refusal(
        `The storage "${name}" cannot keep canvases: its "${part}" has no ${lack.join(", ")}. Test it with testJournal of @sanguine.build/testing/journal.`,
      );
    }
  }
}

async function openGiven(
  { name, open }: Storage,
  report: (problem: Error) => void,
): Promise<Opened> {
  let stores: Stores;

  try {
    stores = await open({ newHistory: randomUUID, report });
  } catch (error) {
    const reasons = is(NoAddress, error) ? error.cause.errors : [error];

    const words = reasons.map((each) => (Error.isError(each) ? each.message : String(each)));

    throw new Refusal(`${name} does not open: ${words.join(", ")}.`, { cause: error });
  }

  await using opened = new AsyncDisposableStack();

  opened.defer(async () => {
    await stores.close?.();
  });
  checkCalls(name, stores);

  const held = opened.move();

  return {
    ...{ journal: stores.journal, clients: stores.clients, isAlone: stores.isAlone === true },
    [Symbol.asyncDispose]: () => held.disposeAsync(),
  };
}

export const openStorage = async (
  place: Place,
  report: (problem: Error) => void,
): Promise<Opened> =>
  "storage" in place ? openGiven(place.storage, report) : openFile(place.file);
