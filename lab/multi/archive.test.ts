import { randomUUID } from "node:crypto";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ask, openCore } from "@sanguine.build/core";
import type { Place } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { expect, test } from "vite-plus/test";
import { create, decide, edit, set, stored } from "../../packages/core/test/words.ts";
import { settings } from "../../packages/journal/test/sqlite-file.ts";
import { takes } from "../../packages/testing/src/takes.ts";
import { readBuilt } from "../../tools/built.ts";
import { fileArchive, sqliteIdentities } from "./archive-local.ts";
import { archivedHistory, type ArchiveStore, readSegment, writeSegment } from "./archive.ts";
import { seek } from "./seek.ts";

const module = await WebAssembly.compile(await readBuilt("core"));
const { signal } = new AbortController();

async function drawing(db: DatabaseSync) {
  db.exec(settings);
  const source = openSqliteJournal(db, randomUUID);
  const canvas = "drawing";
  const { history, fence } = await takes(source, canvas);
  const place = { canvas, history, fence };
  const log = { ...place, log: "" };
  const writer = await openCore(module);
  const operations = [];

  for (const position of [1, 2, 3, 4, 5]) {
    const change =
      position === 1
        ? create("line", { ink: "first" }, "stroke")
        : set("line", "ink", `ink ${position}`);

    const proposal = edit(`A${position}/${position}`, "ann", [change]);
    const random = new Uint8Array(16).fill(position);
    const madeAt = position - 1;
    const named = { ...proposal.edit, madeIn: history, madeAt, random };
    const decided = ask(writer, decide({ ...proposal, edit: named }));

    if (decided.case !== "toStore") {
      throw new Error(decided.case);
    }

    const { expectedHead, entries } = decided.value;
    const id = { position, madeAt, random, digest: named.digest };
    const batch = { ...log, expectedHead, entries, edits: [id], batchId: randomUUID() };
    expect(await source.commit(batch)).toEqual({ tag: "stored", head: position });
    expect(ask(writer, stored(position)).case).toBe("released");
    operations.push({ ...id, entry: entries[0] });
  }

  return { place, log, source, operations, identities: sqliteIdentities(db) };
}

test("interrupted rollover keeps the published prefix and the full SQLite replay", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { place, log, source, operations, identities } = await drawing(db);
  const before = await source.read(log, 0);
  const index = await source.find(log, operations);
  const files = fileArchive(dir.path);
  expect(await writeSegment(source, identities, files, place, 0, 2)).toBe(2);
  let writes = 0;

  const interrupted: ArchiveStore = {
    get: files.get,
    async put(key, bytes) {
      if (++writes === 2) {
        throw new Error("Interrupted before publication");
      }

      await files.put(key, bytes);
    },
  };

  await expect(writeSegment(source, identities, interrupted, place, 2, 4)).rejects.toThrow(
    "Interrupted",
  );
  const reopened = fileArchive(dir.path);
  await expect(archivedHistory(source, reopened, place, 4)).rejects.toThrow("ENOENT");

  for (const through of [2, 4]) {
    if (through === 4) {
      expect(await writeSegment(source, identities, reopened, place, 2, 4)).toBe(4);
    }

    const part = await readSegment(reopened, place, through);
    expect(part.entries).toEqual(operations.slice(through - 2, through));

    const tail = {
      ...source,
      read: async (from: Place, after: number) => {
        expect(after).toBeGreaterThanOrEqual(through);

        return source.read(from, after);
      },
    };

    const reader = await archivedHistory(tail, reopened, place, through);

    for (const position of [5, 1, 4, 0, 3, 2]) {
      const full = await seek(module, source, place, position, signal);
      expect(await seek(module, reader, place, position, signal)).toEqual(full);
    }

    expect(await reader.read(log, 1)).toEqual({
      tag: "entries",
      head: 5,
      entries: [{ position: 2, entry: operations[1]?.entry }],
    });
  }

  expect(await source.read(log, 0)).toEqual(before);
  expect(await source.find(log, operations)).toEqual(index);
});

test("a damaged reread cannot publish and a damaged segment cannot replay", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, identities, place } = await drawing(db);
  const files = fileArchive(dir.path);
  let damage = true;
  const keys: Array<string> = [];

  const store: ArchiveStore = {
    async put(key, bytes) {
      keys.push(key);
      await files.put(key, bytes);
    },
    async get(key) {
      const bytes = await files.get(key);

      return damage && key === keys[0] ? bytes.subarray(1) : bytes;
    },
  };

  await expect(writeSegment(source, identities, store, place, 0, 3)).rejects.toThrow("checksum");
  expect(keys).toHaveLength(1);
  await expect(readSegment(files, place, 3)).rejects.toThrow("ENOENT");
  damage = false;
  await writeSegment(source, identities, store, place, 0, 3);
  const reader = await archivedHistory(source, store, place, 3);
  damage = true;
  await expect(seek(module, reader, place, 4, signal)).rejects.toThrow("checksum");
});

test("a truncated publication marker gives neither a confirmed rollover nor a replay", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, place } = await drawing(db);
  using index = new DatabaseSync(join(dir.path, "drawing.db"), { readOnly: true });
  const files = fileArchive(dir.path);
  let writes = 0;

  const damaged: ArchiveStore = {
    ...files,
    put: (key, bytes) => files.put(key, ++writes === 2 ? bytes.subarray(1) : bytes),
  };

  await expect(writeSegment(source, sqliteIdentities(index), damaged, place, 0, 3)).rejects.toThrow(
    "marker mismatch",
  );
  await expect(archivedHistory(source, files, place, 3)).rejects.toThrow("Invalid archive marker");
  expect((await seek(module, source, place, 5, signal)).objects).toHaveLength(1);
});

test("a gap, an unmatched operation or a restore stops the archive", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, identities, place, log } = await drawing(db);
  const files = fileArchive(dir.path);
  const page = await source.read(log, 0);

  if (page.tag !== "entries") {
    throw new Error(page.tag);
  }

  const gap = { ...source, read: async () => ({ ...page, entries: page.entries.slice(1) }) };
  await expect(writeSegment(gap, identities, files, place, 0, 2)).rejects.toThrow("Nonconsecutive");
  await expect(writeSegment(source, identities, files, place, 1, 2)).rejects.toThrow("ENOENT");
  const ids = await identities(place, 0, 2);
  const wrong = async () => ids.map((id) => ({ ...id, digest: new Uint8Array() }));
  await expect(writeSegment(source, wrong, files, place, 0, 2)).rejects.toThrow(
    "identity mismatch",
  );
  await expect(writeSegment(source, async () => [], files, place, 0, 2)).rejects.toThrow("Missing");
  await writeSegment(source, identities, files, place, 0, 2);
  const reader = await archivedHistory(source, files, place, 2);
  const restored = { ...place, history: "restored" };
  await expect(seek(module, reader, restored, 1, signal)).rejects.toThrow("Wrong archive history");

  const duringWrite: ArchiveStore = {
    ...files,
    async put(key, bytes) {
      await files.put(key, bytes);
      db.prepare("UPDATE canvas SET history = ? WHERE id = ?").run(restored.history, place.canvas);
    },
  };

  await expect(writeSegment(source, identities, duringWrite, place, 2, 4)).rejects.toThrow(
    "history changed",
  );
  await expect(readSegment(files, place, 4)).rejects.toThrow("ENOENT");
  await expect(seek(module, reader, place, 1, signal)).rejects.toThrow("history changed");
});
