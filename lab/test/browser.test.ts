import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, test } from "vite-plus/test";

import { cleanUp, lockFile } from "./lab.ts";
import { evidence, withPeople } from "./people.ts";

afterEach(cleanUp);

const limitMs = 90_000;

test("a move in one tab appears in the other", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const bob = await opensTab("bob");

    await bob.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await bob.sees({ card: "280 180", status: "Nothing to save" });
    await bob.drags(-50, 30);
    await bob.sees({ card: "230 210", status: "Saved" });
    await ann.sees({ card: "230 210" });
  }),
);

test("a tab says saved only when the file has the move", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const unlock = lockFile(lab);

    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saving" });
    await ann.sees({ card: "80 80", status: "Not saved. The server refused it" });
    unlock();
    await ann.drags(10, 20);
    await ann.sees({ card: "90 100", status: "Saved" });
  }),
);

test("the card survives kill -9 and a restart", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const bob = await opensTab("bob");

    await bob.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await lab.kill();
    await ann.sees({ card: "280 180", status: "Saved. No connection" });
    await bob.sees({ card: "280 180", status: "Nothing to save. No connection" });
    await lab.start();

    const cat = await opensTab("cat");

    await cat.sees({ card: "280 180", status: "Nothing to save" });
    await ann.sees({ card: "280 180", status: "Saved" });
    await bob.sees({ card: "280 180", status: "Nothing to save" });
  }),
);

test("a move made while the server is down is saved after it", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await lab.kill();
    await ann.sees({ status: "Nothing to save. No connection" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Not saved yet. No connection" });
    await lab.start();
    await ann.sees({ card: "280 180", status: "Saved" });
  }),
);

test("a failure keeps what the tabs saw, sent and stored", { timeout: limitMs }, async () => {
  const folder = join(evidence, "planted-failure");

  await expect(
    withPeople("planted failure", async ({ opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Saved" });
      throw new Error("planted");
    }),
  ).rejects.toThrow(`planted\nWhat the tabs saw, sent and stored is in ${folder}`);

  const read = (file: string) => readFile(join(folder, file), "utf8");

  expect(await readdir(folder)).toEqual(
    expect.arrayContaining(["seen-by-ann.png", "seen.txt", "storage", "stored.txt", "wire.txt"]),
  );
  expect(await read("seen.txt")).toContain('ann sees the card at 280 180, "Saved"');
  expect(await read("wire.txt")).toMatch(/ann -> edit \S+2\n[^]+ann <- \S+2 saved\n/u);
  expect(await read("stored.txt")).toMatch(/^2 {2}\S+2 {2}\{"x":280,"y":180\}$/mu);
  await rm(folder, { recursive: true });
});
