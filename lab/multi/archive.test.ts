import { randomUUID } from "node:crypto";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { ask, openCore, StateCopy } from "@sanguine.build/core";
import type { Place } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { decodeEntry } from "@sanguine.build/proto/v1";
import { packPart } from "@sanguine.build/proto/v1/pack";
import { expect, test } from "vite-plus/test";
import { readObjects } from "../../apps/www/src/room/receipt.ts";
import { checkSnapshot } from "../../packages/checker/src/check.ts";
import { openThread } from "../../packages/checker/src/thread.ts";
import {
  bytesOf,
  create,
  created,
  decideAt,
  edit,
  entry,
  set,
  stored,
} from "../../packages/core/test/words.ts";
import { settings } from "../../packages/journal/test/sqlite-file.ts";
import { usualMemory } from "../../packages/room/src/budget.ts";
import { openCanvas } from "../../packages/room/src/opening.ts";
import { takes } from "../../packages/testing/src/takes.ts";
import { readBuilt } from "../../tools/built.ts";
import { fileArchive, sqliteIdentities } from "./archive-local.ts";
import { archivedHistory, type ArchiveStore, readSegment, writeSegment } from "./archive.ts";
import { seek } from "./seek.ts";
import { rollover } from "./rollover.ts";

const module = await WebAssembly.compile(await readBuilt("core"));
const { signal } = new AbortController();

test("accessEnded keeps its own request id between indexed edits and alone", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, place, log, operations, identities } = await drawing(db);
  const files = fileArchive(dir.path);
  const change = entry("A6/6", "ann", [created("another")]);
  const requestId = new Uint8Array(16).fill(42);
  const another = new Uint8Array(16).fill(43);

  const removal = (id: Uint8Array) =>
    bytesOf({
      format: change.format,
      writers: [],
      savedAt: change.savedAt,
      kind: {
        case: "accessEnded",
        value: { personId: "bob", by: "ann", endsRuns: true, requestId: id },
      },
    });

  if (change.kind.case !== "edit") {
    throw new Error(change.kind.case);
  }

  const id = {
    position: 7,
    madeAt: 6,
    random: new Uint8Array(16).fill(7),
    digest: change.kind.value.digest,
  };

  const entries = [removal(requestId), bytesOf(change), removal(another)];

  for (const [offset, bytes] of entries.entries()) {
    const expectedHead = 5 + offset;
    const batch = { ...log, batchId: randomUUID(), expectedHead, entries: [bytes] };
    const edits = offset === 1 ? [id] : [];
    expect(await source.commit({ ...batch, edits })).toEqual({
      tag: "stored",
      head: expectedHead + 1,
    });
  }

  await writeSegment(source, identities, files, place, 0, 4);
  const ids = await identities(place, 4, 7);
  expect(ids.map(({ position }) => position)).toEqual([5, 7]);
  const shifted = { ...id, position: 6 };

  for (const [wrong, reason] of [
    [ids.slice(0, 1), "Missing or misplaced"],
    [[...ids, { ...id, position: 8 }], "Extra archive identity"],
    [[...ids.slice(0, 1), shifted], "Missing or misplaced"],
  ] as const) {
    await expect(writeSegment(source, async () => wrong, files, place, 4, 7)).rejects.toThrow(
      reason,
    );
    await expect(readSegment(files, place, 7)).rejects.toThrow("ENOENT");
  }

  await writeSegment(source, identities, files, place, 4, 7);
  await expect(
    writeSegment(source, async () => [{ ...id, position: 8 }], files, place, 7, 8),
  ).rejects.toThrow("Extra archive identity");
  await expect(readSegment(files, place, 8)).rejects.toThrow("ENOENT");
  await writeSegment(source, identities, files, place, 7, 8);
  const reopened = fileArchive(dir.path);
  expect((await readSegment(reopened, place, 7)).entries).toEqual([
    operations[4],
    { position: 6, entry: entries[0], requestId },
    { ...id, entry: entries[1] },
  ]);
  expect((await readSegment(reopened, place, 8)).entries).toEqual([
    { position: 8, entry: entries[2], requestId: another },
  ]);
  const reader = await archivedHistory(source, reopened, place, 8);

  for (const position of [6, 7, 8]) {
    const full = await seek(module, source, place, position, signal);
    expect(await seek(module, reader, place, position, signal)).toEqual(full);
  }

  for (const [after, expected] of [
    [5, requestId],
    [7, another],
  ] as const) {
    const page = await reader.read(log, after);

    if (page.tag !== "entries") {
      throw new Error(page.tag);
    }

    const bytes = page.entries[0]?.entry ?? expect.fail();
    expect(bytes).toEqual(entries[after - 5]);
    expect(decodeEntry(bytes)).toMatchObject({
      ok: true,
      value: { kind: { case: "accessEnded", value: { requestId: expected } } },
    });
  }
});

async function drawing(db: DatabaseSync, count = 5, checkpoint = 0) {
  db.exec(settings);
  const source = openSqliteJournal(db, randomUUID);
  const canvas = "drawing";
  const { history, fence } = await takes(source, canvas);
  const place = { canvas, history, fence };
  const log = { ...place, log: "" };
  const writer = await openCore(module);
  const operations = [];

  for (let position = 1; position <= count; position++) {
    const change =
      position === 1
        ? create("line", { ink: "first" }, "stroke")
        : set("line", "ink", `ink ${position}`);

    const proposal = edit(`A${position}/${position % 10}`, "ann", [change]);
    const random = new Uint8Array(16).fill(position);
    const madeAt = position - 1;
    const named = { ...proposal.edit, madeIn: history, madeAt, random };
    const savedAt = checkpoint ? 1000 + Math.floor((90 * 86_400_000 * madeAt) / (count - 1)) : 1000;
    const decided = ask(writer, decideAt(savedAt, { ...proposal, edit: named }));

    if (decided.case !== "toStore") {
      throw new Error(decided.case);
    }

    const { expectedHead, entries } = decided.value;
    const id = { position, madeAt, random, digest: named.digest };
    const batch = { ...log, expectedHead, entries, edits: [id], batchId: randomUUID() };
    expect(await source.commit(batch)).toEqual({ tag: "stored", head: position });
    expect(ask(writer, stored(position)).case).toBe("released");
    operations.push({ ...id, entry: entries[0] });

    if (position === checkpoint) {
      const name = `at-${position}`;
      await source.beginSnapshot(place, name, position);

      for (let number = 0; ; number++) {
        const part = ask(writer, { case: "snapshot", value: { part: number } });

        if (part.case !== "part") {
          throw new Error(part.case);
        }

        await source.writePart({ canvas, name, number, bytes: await packPart(part.value.part) });

        if (!part.value.more) {
          expect(await source.publishSnapshot(place, name, number + 1)).toEqual({ tag: "done" });
          break;
        }
      }

      const checked = await checkSnapshot({
        journal: source,
        place,
        name,
        stopped: signal,
        openCore: () => openThread(module),
        sleep: async () => {},
      });

      expect(checked.outcome).toEqual({ tag: "good" });
      expect(await source.storeVerdict(place, name, true)).toEqual({ tag: "done" });
    }
  }

  return { place, log, source, operations, identities: sqliteIdentities(db) };
}

test.each([10, 100])(
  "90 days and %i edits: a checked snapshot leaves two live entries",
  async (count) => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
    using db = new DatabaseSync(join(dir.path, "drawing.db"));
    const checkpoint = count - 2;
    const { source, identities, place, operations } = await drawing(db, count, checkpoint);

    for (const [index, savedAt] of [
      [0, 1000],
      [count - 1, 7_776_001_000],
    ] as const) {
      expect(decodeEntry(operations[index]?.entry ?? expect.fail())).toMatchObject({
        ok: true,
        value: { savedAt },
      });
    }

    const files = fileArchive(dir.path);
    let after = 0;

    while (after < checkpoint) {
      after = await writeSegment(
        source,
        identities,
        files,
        place,
        after,
        Math.min(checkpoint, after + 8),
      );
    }

    const full = {
      ...source,
      listSnapshots: async () => ({
        tag: "snapshots" as const,
        snapshots: [],
        head: count,
        start: 1,
      }),
    };

    const reads: Array<number> = [];

    const tail = {
      ...source,
      read: async (from: Place, position: number) => {
        reads.push(position);

        return source.read(from, position);
      },
    };

    const opened = await openCanvas({
      canvas: place.canvas,
      claim: { history: place.history, fence: place.fence },
      claimedHead: count,
      core: await openCore(module),
      openCore: () => openCore(module),
      journal: tail,
      snapshots: { journal: source, check: async () => expect.fail("Unexpected new snapshot") },
      clock: {
        now: Date.now,
        sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
      },
      keptLogBytes: usualMemory.keptLogBytes,
      report: (error) => {
        throw error;
      },
      restored: () => expect.fail("Unexpected restore"),
    });

    if (!opened) {
      expect.fail("The room did not open");
    }

    expect(opened.log.head()).toBe(count);
    expect(opened.unreadUpTo).toBeUndefined();
    expect(reads).toEqual([checkpoint - 1]);
    reads.length = 0;
    const live = await seek(module, tail, place, count, signal);
    expect(reads).toEqual([checkpoint]);
    expect(live.checkpoint).toBe(checkpoint);
    expect(live.objects).toHaveLength(1);
    expect(readObjects(opened.core, StateCopy.confirmed)).toEqual(
      (await seek(module, full, place, count, signal)).objects,
    );
    expect(live.objects[0]?.fields[0]?.value.kind).toEqual({ case: "text", value: `ink ${count}` });
    const archived = await archivedHistory(tail, fileArchive(dir.path), place, checkpoint);

    for (const position of [1, checkpoint - 1, checkpoint, count]) {
      const expected = await seek(module, full, place, position, signal);
      expect((await seek(module, archived, place, position, signal)).objects).toEqual(
        expected.objects,
      );
    }

    expect(reads).toEqual([checkpoint, checkpoint]);
  },
);

test("a failed second page resumes from the verified prefix and preserves every edit", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, place, identities, operations } = await drawing(db);
  const files = fileArchive(dir.path);
  const state = join(dir.path, "progress.db");
  const pages: Array<number> = [];
  let fail = true;

  const limited: typeof source.read = async (from, after) => {
    pages.push(after);

    if (fail && after === 2) {
      throw new Error("Second page unavailable");
    }

    const page = await source.read(from, after);

    return page.tag === "entries" ? { ...page, entries: page.entries.slice(0, 2) } : page;
  };

  const reader = { ...source, read: limited };
  {
    using before = new DatabaseSync(state);
    await expect(rollover(before, reader, files).copy(place, 5, identities)).rejects.toThrow(
      "Second page unavailable",
    );
  }

  fail = false;
  using after = new DatabaseSync(state);
  const restarted = rollover(after, reader, files);
  await expect(restarted.verify(place)).rejects.toThrow("Archive copy incomplete");
  expect(await restarted.copy(place, 5, identities)).toBe(5);
  expect(pages).toEqual([0, 2, 2, 4]);

  for (const [start, end] of [
    [0, 2],
    [2, 4],
    [4, 5],
  ] as const) {
    expect((await readSegment(files, place, end)).entries).toEqual(operations.slice(start, end));
  }

  const complete = await restarted.verify(place);
  expect(await seek(module, complete, place, 5, signal)).toEqual(
    await seek(module, source, place, 5, signal),
  );
});

test("a lost publication reply blocks resume until the same range is verified after restart", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "archive-"));
  using db = new DatabaseSync(join(dir.path, "drawing.db"));
  const { source, place, identities } = await drawing(db);
  const files = fileArchive(dir.path);
  const state = join(dir.path, "progress.db");
  let writes = 0;
  {
    using before = new DatabaseSync(state);

    const interrupted = rollover(before, source, {
      get: files.get,
      async put(key, bytes) {
        await files.put(key, bytes);

        if (++writes === 2) {
          throw new Error("Lost publication reply");
        }
      },
    });

    await expect(interrupted.copy(place, 3, identities)).rejects.toThrow("Lost publication reply");
  }

  using after = new DatabaseSync(state);
  const restarted = rollover(after, source, files);
  await expect(restarted.verify(place)).rejects.toThrow("Archive copy incomplete");
  await expect(restarted.copy(place, 2, identities)).rejects.toThrow("backwards");
  await expect(restarted.copy({ ...place, history: "different" }, 5, identities)).rejects.toThrow(
    "another history",
  );
  expect(await restarted.copy(place, 5, identities)).toBe(5);
  expect((await readSegment(files, place, 5)).after).toBe(3);
  const verified = await restarted.verify(place);

  for (const position of [1, 3, 4, 5]) {
    expect(await seek(module, verified, place, position, signal)).toEqual(
      await seek(module, source, place, position, signal),
    );
  }
});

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
