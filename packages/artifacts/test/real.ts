import { once } from "node:events";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { ClaimingJournal } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";

import { settings } from "../../journal/test/sqlite-file.ts";
import { takes } from "../../testing/src/takes.ts";
import { patience } from "../../room/src/budget.ts";
import { stillOwns, store } from "../../room/src/commit.ts";
import { hexOf } from "../src/files.ts";
import { type Disk, openFolder } from "../src/folder.ts";
import { openLogs } from "../src/logs.ts";
import { openMemory } from "../src/memory.ts";
import { openQuota } from "../src/quota.ts";
import { openSaves, type Room, type Saves } from "../src/saves.ts";

const failNow = (problem: string): never => {
  throw new Error(problem);
};

export type Real = {
  readonly journal: ClaimingJournal;
  readonly saves: Saves;
  readonly room: Room;
  readonly close: () => void;
};

/** The next owner of a canvas: a real database, a real folder, and what the room will do. */
export async function openReal(
  root: string,
  {
    disk,
    around = (journal) => journal,
    newHistory = () => "history",
  }: {
    disk?: Disk;
    around?: (journal: ClaimingJournal) => ClaimingJournal;
    newHistory?: () => string;
  } = {},
): Promise<Real> {
  const database = new DatabaseSync(join(root, "canvas.db"));

  database.exec(settings);

  const journal = around(openSqliteJournal(database, newHistory));
  const { history, fence } = await takes(journal, "canvas");
  const owner = { canvas: "canvas", history, fence };
  const ended = new AbortController();

  const clock = {
    now: () => 7,
    sleep: async (ms: number, stopped: AbortSignal): Promise<void> => {
      if (ms === patience.answerMs && !stopped.aborted) {
        await once(stopped, "abort");
      }
    },
  };

  const renew = async (): Promise<void> => {
    if (!(await stillOwns(journal, owner, clock, ended.signal, () => {}))) {
      ended.abort();
    }
  };

  const room: Room = {
    ...{ history, renew, ended: ended.signal, isOpen: () => true },
    ...openLogs({ journal, owner, renew }),
    send: async ({ log, expectedHead, entry, edit }) => {
      const batch = { ...owner, log, expectedHead, batchId: crypto.randomUUID() };

      const outcome = await store(
        journal,
        { ...batch, entries: [entry], edits: [edit] },
        clock,
        ended.signal,
        () => {},
        () => {},
      );

      switch (outcome.tag) {
        case "stored":
          return "stored";
        case "known":
        case "stepped down":
          ended.abort();

          return "stepped down";
        case "too large":
          return "too large";
      }
    },
  };

  const files = await openFolder(join(root, "files"), {
    tell: failNow,
    ...(disk ? { disk } : null),
  });

  const space = await (await openQuota(files, { tell: () => {} }))(await hexOf("canvas"));
  const parts = { canvas: "canvas", room, files, space, memory: openMemory(), now: () => 7 };

  return { journal, room, saves: openSaves(parts), close: () => database.close() };
}
