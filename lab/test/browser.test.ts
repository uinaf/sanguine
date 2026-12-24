import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, test } from "vite-plus/test";

import { cleanUp, clientsIn, lockFile, loseFile, storedIn } from "./lab.ts";
import { evidence, placesIn, withPeople } from "./people.ts";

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

test(
  "a drop is not saved until its own edit is, also with a second drag",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Saved" });
      await ann.digestsWait();
      await ann.drags(50, 0);
      await ann.sees({ card: "330 180", status: "Not saved yet. Do not close this tab" });
      await ann.grabs(10, 20);
      await ann.sees({ card: "340 200", status: "Not saved yet. Do not close this tab" });
      await ann.digestsGoOn(1);
      await ann.sees({ card: "340 200", status: "Moving" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80", "280 180", "330 180"]);
      await ann.drops();
      await ann.sees({ card: "340 200", status: "Not saved yet. Do not close this tab" });
      await ann.digestsGoOn(Infinity);
      await ann.sees({ card: "340 200", status: "Saved" });
    }),
);

test("a drop that the device cannot keep goes back", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await ann.fillsDevice();
    await ann.drags(50, 0);
    await ann.sees({ card: "280 180", status: "Not saved. This tab could not keep it" });
    await ann.reloads();
    await ann.sees({ card: "280 180", status: "Nothing to save" });
    await ann.drags(10, 20);
    await ann.sees({ card: "290 200", status: "Saved" });
    expect(clientsIn(lab).length, "client ids after a reload").toBe(1);
  }),
);

test("a closed tab leaves its unsent move to the next one", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await lab.kill();
    await ann.sees({ status: "Nothing to save. No connection" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Not saved yet. No connection" });
    await ann.closes();
    await lab.start();

    const bob = await opensTab("bob");

    await bob.sees({ card: "280 180", status: "Nothing to save" });
    expect(placesIn(lab)).toEqual(["80 80", "280 180"]);
    expect(new Set(storedIn(lab).map(({ clientId }) => clientId)).size, "client ids").toBe(1);
  }),
);

test("a copied tab never uses a number again", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const [first, second] = [await ann.opensEmptyTab("bob"), await ann.opensEmptyTab("cat")];
    const bob = await first.opensLab();

    await bob.sees({ card: "80 80", status: "Nothing to save" });
    expect(clientsIn(lab).length, "client ids of two open tabs").toBe(2);
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await bob.sees({ card: "280 180" });
    await bob.drags(10, 0);
    await bob.sees({ card: "290 180", status: "Saved" });
    await ann.sees({ card: "290 180" });
    await ann.closes();

    const cat = await second.opensLab();

    await cat.sees({ card: "290 180", status: "Nothing to save" });
    await cat.drags(20, 20);
    await cat.sees({ card: "310 200", status: "Saved" });

    const names = storedIn(lab).map(({ clientId, editNumber }) => ({ clientId, editNumber }));
    const [anns = "", bobs = ""] = new Set(names.map(({ clientId }) => clientId));

    expect(names, "who saved what").toEqual([
      { clientId: anns, editNumber: 1 },
      { clientId: anns, editNumber: 2 },
      { clientId: bobs, editNumber: 1 },
      { clientId: anns, editNumber: 3 },
    ]);
  }),
);

test(
  "a move without a known end stays until the person decides",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const question = "A move to 280 180 was not saved";
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await lab.kill();
      await ann.sees({ status: "Nothing to save. No connection" });
      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Not saved yet. No connection" });
      await loseFile(lab);
      await lab.start();
      await ann.sees({ card: "80 80", status: "Not saved", question });
      await ann.reloads();
      await ann.sees({ card: "80 80", status: "Nothing to save", question });
      await ann.clicks("Move it there");
      await ann.sees({ card: "280 180", status: "Saved", question: "" });
      await ann.reloads();
      await ann.sees({ card: "280 180", status: "Nothing to save", question: "" });
    }),
);

test("a card that could not be created can be tried again", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensWaitingTab }) => {
    const ann = await opensWaitingTab("ann");

    await ann.sees({ card: "nowhere", status: "Nothing to save" });

    const unlock = lockFile(lab);

    await ann.digestsGoOn(Infinity);
    await ann.sees({ card: "nowhere", status: "The card could not be created" });
    unlock();
    await ann.clicks("Try again");
    await ann.sees({ card: "80 80", status: "Nothing to save" });
    expect(placesIn(lab)).toEqual(["80 80"]);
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
