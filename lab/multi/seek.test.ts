import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ask, openCore } from "@sanguine.build/core";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { packPart } from "@sanguine.build/proto/v1/pack";
import { expect, onTestFinished, test } from "vite-plus/test";
import { settings } from "../../packages/journal/test/sqlite-file.ts";
import { create, decide, edit, set, stored } from "../../packages/core/test/words.ts";
import { takes } from "../../packages/testing/src/takes.ts";
import { readBuilt } from "../../tools/built.ts";
import { seek } from "./seek.ts";

test("replay uses only a checked checkpoint and stops at the requested edit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sanguine-replay-"));
  onTestFinished(() => rm(dir, { recursive: true }));
  using db = new DatabaseSync(join(dir, "history.db"));
  db.exec(settings);
  const journal = openSqliteJournal(db, randomUUID);
  const canvas = "drawing";
  const { history, fence } = await takes(journal, canvas);
  const place = { history, canvas, fence };
  const module = await WebAssembly.compile(await readBuilt("core"));
  const writer = await openCore(module);
  const { signal } = new AbortController();

  for (const position of [1, 2, 3]) {
    const change =
      position === 1
        ? create("line", { ink: "first" }, "stroke")
        : set("line", "ink", position === 2 ? "second" : "third");

    const decided = ask(writer, decide(edit(`A${position}/x`, "ann", [change])));

    if (decided.case !== "toStore") {
      throw new Error(decided.case);
    }

    const { expectedHead, entries } = decided.value;
    expect(
      await journal.commit({ ...place, log: "", batchId: randomUUID(), expectedHead, entries }),
    ).toMatchObject({ tag: "stored", head: position });
    expect(ask(writer, stored(position)).case).toBe("released");

    if (position < 3) {
      const name = `at-${position}`;
      await journal.beginSnapshot(place, name, position);

      for (let number = 0; ; number++) {
        const part = ask(writer, { case: "snapshot", value: { part: number } });

        if (part.case !== "part") {
          throw new Error(part.case);
        }

        await journal.writePart({ canvas, name, number, bytes: await packPart(part.value.part) });

        if (!part.value.more) {
          expect(await journal.publishSnapshot(place, name, number + 1)).toEqual({ tag: "done" });
          break;
        }
      }

      if (position === 1) {
        await journal.storeVerdict(place, name, true);
      }
    }
  }

  const full = {
    ...journal,
    listSnapshots: async () => ({
      tag: "snapshots" as const,
      snapshots: [],
      head: 3,
      start: 1,
    }),
  };

  for (const position of [3, 0, 2, 1]) {
    const answer = await seek(module, journal, place, position, signal);
    expect(answer.checkpoint).toBe(position ? 1 : 0);
    expect(answer.objects).toEqual((await seek(module, full, place, position, signal)).objects);

    if (position) {
      expect(answer.objects[0]?.fields[0]?.value.kind).toEqual({
        case: "text",
        value: ["", "first", "second", "third"][position],
      });
    } else {
      expect(answer.objects).toEqual([]);
    }
  }

  await expect(seek(module, journal, place, 4, signal)).rejects.toThrow("Unavailable position");
  await expect(
    seek(module, { ...journal, readPart: async () => ({ tag: "damaged" }) }, place, 2, signal),
  ).rejects.toThrow("Unavailable checkpoint");
  await expect(seek(module, journal, place, 2, AbortSignal.abort())).rejects.toThrow();
});
