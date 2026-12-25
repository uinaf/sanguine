import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import "../../core/test/whole.ts";
import type { ClaimingJournal, ClientIds, Elsewhere, Owner, Place } from "../src/journal.ts";
import { openSqliteClients, openSqliteJournal } from "../src/sqlite.ts";
import { settings } from "./sqlite-file.ts";
import { type Adapter, type LeftOut, type Store, testJournal } from "./suite.ts";

const outside = (fence: number): number => fence * 10 + 7;
const inside = (fence: number): number => (fence - 7) / 10;
const entriesInAPart = 1000;

const placeInside = ({ fence, ...place }: Place): Place =>
  fence === undefined ? place : { ...place, fence: inside(fence) };

const fromOutside = (elsewhere: Elsewhere): Elsewhere =>
  elsewhere.tag === "other_fence"
    ? { tag: "other_fence", fence: outside(elsewhere.fence) }
    : elsewhere;

const ownerInside = ({ canvas, history, fence }: Owner): Owner => ({
  ...{ canvas, history, fence: inside(fence) },
});

function openStrange(database: DatabaseSync): ClaimingJournal {
  const { claim, claimFor, commit, extend, find, giveBack, read, renew } = openSqliteJournal(
    database,
    () => crypto.randomUUID(),
  );

  return {
    claim: async (canvas) => {
      const { fence, ...rest } = await claim(canvas);

      return { ...rest, fence: outside(fence) };
    },
    commit: async (batch) => {
      const answer = await commit({ ...batch, fence: inside(batch.fence) });

      return answer.tag === "fenced" ? { tag: "fenced", fence: outside(answer.fence) } : answer;
    },
    find: async (from, ids) => {
      const finding = await find(placeInside(from), ids);

      return finding.tag === "found"
        ? {
            ...finding,
            edits: finding.edits.map(
              (edit) => edit && { ...edit, digest: Buffer.from(edit.digest) },
            ),
          }
        : fromOutside(finding);
    },
    renew: (owner) => renew(ownerInside(owner)),
    claimFor: async (canvas, address, attempt, why) => {
      const answer = await claimFor(
        ...[canvas, address, attempt],
        why?.tag === "again" ? { tag: "again", owner: ownerInside(why.owner) } : why,
      );

      return answer.tag === "held" ? answer : { ...answer, fence: outside(answer.fence) };
    },
    extend: (owners) => extend(owners.map(ownerInside)),
    giveBack: (owner) => giveBack(ownerInside(owner)),
    read: async (from, after) => {
      const reading = await read(placeInside(from), after).catch(() => {
        throw new Error("another text");
      });

      switch (reading.tag) {
        case "entries":
          return {
            ...reading,
            entries: reading.entries
              .slice(0, entriesInAPart)
              .map(({ position, entry }) => ({ position, entry: Buffer.from(entry) })),
          };
        case "starts_at":
          return reading;
        default:
          return fromOutside(reading);
      }
    },
  };
}

const alone: LeftOut = {
  leftOut: "only one process can reach this store",
  tell: (line) => {
    process.stdout.write(line);
  },
};

const strange: Adapter<Store> = {
  newStore: async () => {
    const folder = mkdtempSync(join(tmpdir(), "sanguine-strange-"));
    const databases: Array<DatabaseSync> = [];
    const journals = new Map<string, ClaimingJournal>();
    const clients = new Map<string, ClientIds>();

    return {
      open: async (canvas) => {
        const known = journals.get(canvas);

        if (known !== undefined) {
          return known;
        }

        const database = new DatabaseSync(join(folder, `${databases.length}.db`));

        databases.push(database);
        database.exec(settings);

        const journal = openStrange(database);

        journals.set(canvas, journal);
        clients.set(canvas, openSqliteClients(database));

        return journal;
      },
      clients: async (canvas) => {
        const known = clients.get(canvas);

        if (known === undefined) {
          throw new Error(`nobody has opened the journal of "${canvas}"`);
        }

        return known;
      },
      close: async () => {
        for (const database of databases) {
          database.close();
        }

        rmSync(folder, { recursive: true, force: true });
      },
    };
  },
  secondProcess: alone,
  damage: alone,
  time: alone,
  restore: alone,
};

testJournal(strange);
