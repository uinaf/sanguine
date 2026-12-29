import { link, mkdtempDisposable, open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { instance, is, literal, number, object, parse } from "valibot";
import type { ArchiveStore, Identities } from "./archive.ts";

const Identity = object({
  position: number(),
  madeAt: number(),
  random: instance(Uint8Array),
  digest: instance(Uint8Array),
});

/** The journal's edit index holds the part of an operation id absent from the entry. */
export function sqliteIdentities(db: DatabaseSync): Identities {
  const select = db.prepare(`
    SELECT e.position, e.made_at AS madeAt, e.random, e.digest
    FROM edit AS e JOIN canvas AS c ON c.id = e.canvas
    WHERE e.canvas = ? AND c.history = ? AND e.log = ''
      AND e.position > ? AND e.position <= ?
    ORDER BY e.position
  `);

  return async ({ canvas, history }, after, through) =>
    select.all(canvas, history, after, through).map((row) => parse(Identity, row));
}

/** The directory already exists. A reader sees a complete immutable object or no object. */
export function fileArchive(directory: string): ArchiveStore {
  function path(key: string) {
    if (!/^[a-f0-9]{64}$/u.test(key)) {
      throw new Error("Invalid archive key");
    }

    return join(directory, key);
  }

  return {
    get: (key) => readFile(path(key)),
    async put(key, bytes) {
      const target = path(key);
      await using dir = await mkdtempDisposable(join(directory, ".writing-"));
      const part = join(dir.path, "object");
      await writeFile(part, bytes, { flush: true });

      try {
        await link(part, target);
      } catch (error) {
        if (
          !is(object({ code: literal("EEXIST") }), error) ||
          !(await readFile(target)).equals(bytes)
        ) {
          throw error;
        }
      }

      await using folder = await open(directory);
      await folder.sync();
    },
  };
}
