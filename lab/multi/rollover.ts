import { randomUUID } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { SnapshotPlace } from "@sanguine.build/journal";
import { number, object, parse, string } from "valibot";
import type { Host } from "../../packages/server/src/host.ts";
import { archivedHistory, writeSegment, type ArchiveStore, type Identities } from "./archive.ts";
import { fileArchive, sqliteIdentities } from "./archive-local.ts";
import { Drawing } from "../page/stroke.ts";

const Progress = object({ history: string(), through: number(), target: number() });

/** The operator pauses the room before copying. Only a verified prefix can reopen it. */
export function rollover(db: DatabaseSync, source: Host["history"], store: ArchiveStore) {
  db.exec(`CREATE TABLE IF NOT EXISTS archive_progress (
    canvas TEXT PRIMARY KEY, history TEXT NOT NULL,
    through INTEGER NOT NULL CHECK(through >= 0),
    target INTEGER NOT NULL CHECK(target >= through)
  ) STRICT`);
  const find = db.prepare("SELECT history, through, target FROM archive_progress WHERE canvas=?");

  const begin = db.prepare(`INSERT INTO archive_progress VALUES(?,?,0,?)
    ON CONFLICT(canvas) DO UPDATE SET target=excluded.target`);

  const advance = db.prepare(
    "UPDATE archive_progress SET through=? WHERE canvas=? AND history=? AND through=?",
  );

  let copying = false;

  function progress(place: SnapshotPlace) {
    const row = find.get(place.canvas);

    if (!row) {
      return { through: 0, target: 0 };
    }

    const saved = parse(Progress, row);

    if (saved.history !== place.history) {
      throw new Error("Archive belongs to another history");
    }

    return saved;
  }

  async function verify(place: SnapshotPlace, onMissing?: (cause: unknown) => Promise<void>) {
    const { through, target } = progress(place);

    if (through !== target) {
      throw new Error("Archive copy incomplete");
    }

    return through ? archivedHistory(source, store, place, through, onMissing) : source;
  }

  return {
    verify,
    recorded: (canvas: string) => Boolean(find.get(canvas)),
    async copy(place: SnapshotPlace, position: number, identities: Identities) {
      if (copying) {
        throw new Error("Archive copy in progress");
      }

      copying = true;

      try {
        const saved = progress(place);
        const { target } = saved;
        let { through } = saved;

        if (!Number.isSafeInteger(position) || position < target) {
          throw new Error("Archive target moved backwards");
        }

        for (const end of [target, position]) {
          if (through === end) {
            continue;
          }

          begin.run(place.canvas, place.history, end);

          while (through < end) {
            const next = await writeSegment(source, identities, store, place, through, end);

            if (advance.run(next, place.canvas, place.history, through).changes !== 1) {
              throw new Error("Archive cursor changed");
            }

            through = next;
          }
        }

        await verify(place);

        return through;
      } finally {
        copying = false;
      }
    },
  };
}

/** Copy only while the rehearsal is stopped. Its journal takes an exclusive file lock. */
export async function archiveStopped(file: string, { rebuild = false } = {}) {
  await Promise.all([stat(file), stat(`${file}.profiles.sqlite`)]);
  using journal = new DatabaseSync(file);
  journal.exec(
    "PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; BEGIN EXCLUSIVE; COMMIT",
  );
  const canvas = Drawing.name;

  const history = parse(
    string(),
    journal.prepare("SELECT history FROM canvas WHERE id=?").get(canvas)?.["history"],
  );

  using db = new DatabaseSync(`${file}.profiles.sqlite`);

  if (db.prepare("SELECT paused FROM emergency WHERE id=1").get()?.["paused"] !== 1) {
    throw new Error("Pause the drawing before archiving");
  }

  const source = openSqliteJournal(journal, randomUUID);
  const place = { canvas, history };
  const list = await source.listSnapshots(place);

  if (list.tag !== "snapshots") {
    throw new Error("Cannot read the drawing history");
  }

  const directory = `${file}.archive`;

  if (rebuild) {
    const saved = parse(
      Progress,
      db
        .prepare("SELECT history, through, target FROM archive_progress WHERE canvas=?")
        .get(canvas),
    );

    if (saved.history !== history || list.start > 1 || list.head < saved.target) {
      throw new Error("Rebuild requires the complete original journal");
    }

    await mkdir(directory);
    db.prepare("UPDATE archive_progress SET through=0, target=? WHERE canvas=?").run(
      list.head,
      canvas,
    );
  } else {
    await mkdir(directory, { recursive: true });
  }

  return await rollover(db, source, fileArchive(directory)).copy(
    place,
    list.head,
    sqliteIdentities(journal),
  );
}
