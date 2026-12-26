import { statfsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { test, expect } from "vite-plus/test";

import "../../core/test/whole.ts";
import { claimed, whatItReads } from "../../testing/src/suite.ts";
import { hasSmallVolumes, openSmallVolume } from "../../testing/src/volume.ts";
import { fileSpace } from "../src/budget.ts";
import { openSqliteClients, openSqliteJournal } from "../src/sqlite.ts";
import { settings } from "./sqlite-file.ts";

test.skipIf(!hasSmallVolumes)(
  "on a full disk a save says why nobody knows its end, and it is stored once there is space",
  async () => {
    using volume = openSmallVolume();
    using database = new DatabaseSync(join(volume.folder, "canvas.db"));

    database.exec(`PRAGMA locking_mode = EXCLUSIVE; ${settings}`);

    const { journal, batch } = await claimed(openSqliteJournal(database, () => "history"));

    const next = {
      ...batch,
      batchId: "large",
      expectedHead: 2,
      entries: [new Uint8Array(100_000)],
    };

    await journal.commit(batch);
    await volume.fill();
    expect(await journal.commit(next)).toEqual({ tag: "unknown", reason: "full" });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
    volume.makeSpace();
    expect(await journal.commit(next)).toEqual({ tag: "stored", head: 3 });
  },
);

test.skipIf(!hasSmallVolumes)(
  "after the last save that fits, the disk has space for new pages and for its claims",
  async () => {
    using volume = openSmallVolume(128);
    using database = new DatabaseSync(join(volume.folder, "canvas.db"));

    const freeBytes = () => {
      const { bavail, bsize } = statfsSync(volume.folder);

      return bavail * bsize;
    };

    database.exec(`PRAGMA locking_mode = EXCLUSIVE; ${settings}`);

    const { journal, batch } = await claimed(
      openSqliteJournal(database, () => "history", { freeBytes }),
    );

    const clients = openSqliteClients(database, { freeBytes });
    const { canvas, history, fence } = batch;
    const saved = [];
    let head = batch.expectedHead;

    for (const bytes of [
      ...Array.from({ length: 900 }, () => 300),
      ...Array.from({ length: 40 }, () => 4 * 1024 * 1024),
    ]) {
      const answer = await journal.commit({
        ...batch,
        batchId: `${head}`,
        expectedHead: head,
        entries: [new Uint8Array(bytes)],
      });

      saved.push(answer.tag);

      if (answer.tag === "stored") {
        head = answer.head;
      }
    }

    const { reserveBytes } = fileSpace;

    expect(saved.at(-1), "it stops").toBe("failed");
    expect(saved.filter((tag) => tag === "stored").length, "large ones too").toBeGreaterThan(905);
    expect(freeBytes(), "it saves as long as it can").toBeLessThan(fileSpace.enoughBytes);
    expect(freeBytes(), "the last save does not take the part of new pages").toBeGreaterThan(
      reserveBytes / 2,
    );

    for (let second = 0; second < 1200; second += 1) {
      expect(await journal.extend([{ canvas, history, fence }])).toEqual(["held"]);
    }

    await clients.remember(canvas, "a new page", { id: "ann" });
    expect(freeBytes()).toBeGreaterThan(reserveBytes / 2);
  },
);
