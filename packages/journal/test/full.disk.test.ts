import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { test, expect } from "vite-plus/test";

import "../../core/test/whole.ts";
import { claimed, whatItReads } from "../../testing/src/suite.ts";
import { hasSmallVolumes, openSmallVolume } from "../../testing/src/volume.ts";
import { openSqliteJournal } from "../src/sqlite.ts";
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
