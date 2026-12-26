import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, expect, test } from "vite-plus/test";

import { openStorage } from "../storage.ts";
import { watchFile, watchStorage } from "../watch.ts";
import { cleanUp, later } from "./lab.ts";
import { takes } from "../../packages/testing/src/takes.ts";

afterEach(cleanUp);

const standStill = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

test("a slow save and a standstill are written down, and a fast save is not", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-watch-"));
  const file = join(folder, watchFile);
  const real = openStorage(join(folder, "lab.db"), () => "history");
  let slowerMs = 0;

  const storage = watchStorage(file, {
    ...real,
    journal: {
      ...real.journal,
      deleteLeftover: (canvas) => {
        standStill(slowerMs);

        return real.journal.deleteLeftover(canvas);
      },
      commit: (batch) => {
        standStill(slowerMs);

        return real.journal.commit(batch);
      },
    },
  });

  later(storage.close);

  const said = async () =>
    (await readFile(file, "utf8").catch(() => ""))
      .replaceAll(/^\d{13} /gmu, "")
      .replaceAll(/\d{4} ms/gu, "MS")
      .trim()
      .split("\n");

  const { history, fence } = await takes(storage.journal, "lab");

  const save = (expectedHead: number) =>
    storage.journal.commit({
      ...{ canvas: "lab", history, fence, log: "", expectedHead },
      batchId: String(expectedHead),
      entries: [new Uint8Array([1])],
    });

  expect(await save(0)).toEqual({ tag: "stored", head: 1 });
  await sleep(600);
  expect(await said()).toEqual([""]);

  slowerMs = 1500;
  expect(await save(1)).toEqual({ tag: "stored", head: 2 });
  await expect.poll(said).toEqual(["a save took MS", "the server stood still for MS"]);

  standStill(1500);
  await expect
    .poll(said)
    .toEqual(["a save took MS", "the server stood still for MS", "the server stood still for MS"]);

  expect(await storage.journal.deleteLeftover("lab")).toEqual({ tag: "nothing_left" });
  await expect
    .poll(async () => (await said()).slice(3))
    .toEqual(["a write of a snapshot took MS", "the server stood still for MS"]);
});
