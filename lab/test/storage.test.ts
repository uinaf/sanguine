import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vite-plus/test";

import { openStorage, type Storage } from "../storage.ts";

const holdFile = `
  const { DatabaseSync } = require("node:sqlite");
  const database = new DatabaseSync(process.argv[1]);

  database.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN IMMEDIATE");
  process.stdout.write("held");
  setTimeout(() => database.close(), 300);
`;

function openAgain(file: string): string {
  try {
    openStorage(file, () => "history").close();

    return "the storage opens";
  } catch (error) {
    return String(error);
  }
}

test("the storage waits for another program that holds the file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-storage-"));
  const file = join(folder, "lab.db");

  try {
    openStorage(file, () => "history").close();

    const holder = spawn(process.execPath, ["-e", holdFile, file], {
      stdio: ["ignore", "pipe", "inherit"],
    });

    await once(holder.stdout, "data");
    expect(openAgain(file)).toBe("the storage opens");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

async function writeAgain({ clients }: Storage): Promise<{ error: string; ms: number }> {
  const start = performance.now();
  const error = await clients.remember("canvas", "a tab", { id: "ann" }).then(() => "none", String);

  return { error, ms: performance.now() - start };
}

test("a write never waits for another program that holds the file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-storage-"));
  const file = join(folder, "lab.db");
  const storage = openStorage(file, () => "history");
  const holder = new DatabaseSync(file);

  try {
    holder.exec("BEGIN IMMEDIATE");

    const tries: Array<{ error: string; ms: number }> = [];

    for (let round = 1; round <= 3; round += 1) {
      tries.push(await writeAgain(storage));
    }

    expect(new Set(tries.map(({ error }) => error))).toEqual(
      new Set(["Error: database is locked"]),
    );

    const shortest = Math.min(...tries.map(({ ms }) => ms));

    expect(shortest < 50 ? "it gives up at once" : "it waits").toBe("it gives up at once");
  } finally {
    holder.close();
    storage.close();
    await rm(folder, { recursive: true, force: true });
  }
});
