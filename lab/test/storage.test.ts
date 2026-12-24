import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { openStorage } from "../storage.ts";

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
