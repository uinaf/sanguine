import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Storage, Stores } from "@sanguine.build/journal/storage";
import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { expect, test } from "vite-plus/test";

import { freePort, newFolder, open, openTab, sees } from "./harness.ts";

const own = (
  file: string,
  {
    said,
    change = (stores) => stores,
  }: { said: Array<string>; change?: (stores: Stores) => Stores },
): Storage => ({
  name: "my store",
  open: async ({ newHistory, report }) => {
    const database = new DatabaseSync(file);

    database.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA journal_mode = WAL");

    said.push("open");
    report(new Error("its disk is slow"));

    return change({
      journal: openSqliteJournal(database, newHistory),
      clients: openSqliteClients(database),
      close: async () => {
        said.push("close");
        database.close();
      },
    });
  },
});

const withoutClaims = (stores: Stores): Stores => ({
  ...stores,
  journal: Object.assign({}, stores.journal, { extend: undefined, giveBack: undefined }),
});

const card = {
  kind: "changes",
  changes: [
    {
      seenUpTo: 0,
      kind: {
        case: "create",
        value: {
          ...{ objectId: "card", type: "task", point: { x: 0, y: 0 } },
          place: { parentId: "", order: Uint8Array.of(128) },
          fields: [],
        },
      },
    },
  ],
} as const;

test("a storage of the app keeps the canvas over a restart, and closes after the server", async () => {
  const file = join(newFolder(), "own.db");
  const said: Array<string> = [];
  const first = await open({ storage: own(file, { said }) });
  const ann = await openTab(first.port);

  await sees(() => ann.picture().connection, "live");
  await ann.add(card);
  await sees(() => ann.picture().list.map(({ state }) => state), ["saved"]);
  await first.server[Symbol.asyncDispose]();
  expect(said).toEqual(["open", "close"]);
  expect(first.problems).toEqual(["its disk is slow"]);

  const second = await open({ storage: own(file, { said }) });
  const bob = await openTab(second.port);

  await sees(() => bob.picture().objects.has("card"), true);
});

test("a journal without a call that the server needs is refused by name, closed, and the port stays free", async () => {
  const port = await freePort();
  const said: Array<string> = [];

  await expect(
    open({ port, storage: own(join(newFolder(), "own.db"), { said, change: withoutClaims }) }),
  ).rejects.toThrow(
    'The storage "my store" cannot keep canvases without journal.extend, journal.giveBack. Test it with testJournal of @sanguine.build/testing/journal.',
  );
  expect(said).toEqual(["open", "close"]);
  await open({ port });
});

test("a storage in plain JavaScript that gives nothing back is refused with a sentence", async () => {
  const storage: Storage = { name: "my store", open: Object.assign(async () => undefined) };

  await expect(open({ storage })).rejects.toThrow(
    'The storage "my store" cannot keep canvases without journal, clients.',
  );
});

test("a storage that does not open is refused with its name and its reason", async () => {
  const storage: Storage = { name: "my store", open: () => Promise.reject(new Error("no key")) };

  await expect(open({ storage })).rejects.toThrow("my store does not open: no key.");
});
