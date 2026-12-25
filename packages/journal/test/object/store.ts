import { parse } from "valibot";

import type { ClientIds } from "../../src/journal.ts";
import { Answers } from "../second-process.ts";
import { answers } from "./answers.ts";
import type { Adapter, Store } from "../../../testing/src/suite.ts";
import type { SnapshotAdapter, SnapshotJournal } from "../snapshot-suite.ts";
import type { Value } from "./wire.ts";
import type { Objects } from "./workerd.ts";

export type ObjectStore = Omit<Store, "open"> & {
  open: (canvas: string) => Promise<SnapshotJournal>;
  name: string;
};

let stores = 0;

const one = async (answered: Promise<ReadonlyArray<unknown>>) => (await answered)[0];

function journalIn(objects: Objects, name: string): SnapshotJournal {
  const ask = (call: keyof SnapshotJournal, ...args: ReadonlyArray<Value>) =>
    one(objects.ask(name, { target: "journal", call, rounds: [args] }));

  return {
    claim: async (...given) => parse(answers.claim, await ask("claim", ...given)),
    commit: async (...given) => parse(answers.commit, await ask("commit", ...given)),
    read: async (...given) => parse(answers.read, await ask("read", ...given)),
    find: async (...given) => parse(answers.find, await ask("find", ...given)),
    renew: async (...given) => parse(answers.renew, await ask("renew", ...given)),
    claimFor: async (...given) => parse(answers.claimFor, await ask("claimFor", ...given)),
    extend: async (...given) => parse(answers.extend, await ask("extend", ...given)),
    giveBack: async (...given) => parse(answers.nothing, await ask("giveBack", ...given)),
    beginSnapshot: async (...given) => parse(answers.done, await ask("beginSnapshot", ...given)),
    writePart: async (...given) => parse(answers.done, await ask("writePart", ...given)),
    publishSnapshot: async (...given) =>
      parse(answers.done, await ask("publishSnapshot", ...given)),
    storeVerdict: async (...given) => parse(answers.done, await ask("storeVerdict", ...given)),
    removeSnapshot: async (...given) => parse(answers.done, await ask("removeSnapshot", ...given)),
    allowSnapshots: async (...given) =>
      parse(answers.allowed, await ask("allowSnapshots", ...given)),
    deleteLeftover: async (...given) =>
      parse(answers.deleted, await ask("deleteLeftover", ...given)),
    listSnapshots: async (...given) => parse(answers.list, await ask("listSnapshots", ...given)),
    readPart: async (...given) => parse(answers.part, await ask("readPart", ...given)),
  };
}

/** One object for all canvases of a store. Its second process is a second journal in this object. */
export function objectStores(
  objects: () => Objects,
): Adapter<ObjectStore> & SnapshotAdapter<ObjectStore> {
  const changing =
    ({ name }: ObjectStore) =>
    async (call: string, ...args: ReadonlyArray<string | number | Uint8Array>): Promise<void> => {
      await objects().ask(name, { target: "sql", call, rounds: [args] });
    };

  return {
    newStore: async () => {
      const name = `store-${(stores += 1)}`;
      const journal = journalIn(objects(), name);

      const ask = (call: keyof ClientIds, ...args: ReadonlyArray<Value>) =>
        one(objects().ask(name, { target: "clients", call, rounds: [args] }));

      return {
        name,
        open: async () => journal,
        clients: async () => ({
          remember: async (...given) => parse(answers.nothing, await ask("remember", ...given)),
          knows: async (...asked) => parse(answers.known, await ask("knows", ...asked)),
        }),
        close: async () => {},
      };
    },
    secondProcess: async ({ name }) => ({
      claims: (canvas) => journalIn(objects(), name).claim(canvas),
      commits: async (batches) =>
        parse(
          Answers,
          await objects().ask(name, {
            ...{ target: "journal", call: "commit" },
            rounds: batches.map((batch) => [batch]),
          }),
        ),
      dies: (batch, dieAt) =>
        objects().dies(name, { target: "journal", call: "commit", rounds: [[batch]], dieAt }),
    }),
    damage: (store) => {
      const change = changing(store);

      return {
        loses: ({ canvas, log }, position) =>
          change(
            "DELETE FROM entry WHERE canvas = ? AND log = ? AND position = ?",
            ...[canvas, log, position],
          ),
        gets: ({ canvas, log }, position, entry) =>
          change(
            "INSERT INTO entry (canvas, log, position, entry) VALUES (?, ?, ?, ?)",
            ...[canvas, log, position, entry],
          ),
        losesPart: (...part) =>
          change("DELETE FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ?", ...part),
        changesPart: (canvas, name, number, bytes) =>
          change(
            "UPDATE snapshot_part SET bytes = ? WHERE canvas = ? AND name = ? AND number = ?",
            ...[bytes, canvas, name, number],
          ),
        copiesPart: (canvas, { from, to }) =>
          change(
            `UPDATE snapshot_part SET (bytes, digest) = (
              SELECT bytes, digest FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ?
            ) WHERE canvas = ? AND name = ? AND number = ?`,
            ...[canvas, ...from, canvas, ...to],
          ),
      };
    },
    time: (store) => (canvas, ms) =>
      changing(store)("UPDATE canvas SET extended = extended - ? WHERE id = ?", ms, canvas),
    restore: (store) => (canvas, history, backTo) =>
      changing(store)(
        `UPDATE canvas SET history = ?, extended = NULL, for_stop = 0,
          earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))
        WHERE id = ?`,
        ...[history, backTo, canvas],
      ),
  };
}
