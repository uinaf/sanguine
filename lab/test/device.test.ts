import { afterEach, expect, test } from "vite-plus/test";

import { cleanUp, lockFile, loseFile } from "./lab.ts";
import { blockStorage, placesIn, stallStorage, withPeople } from "./people.ts";

afterEach(cleanUp);

const limitMs = 90_000;

test("a move that nobody saved stays until it is saved", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await lab.kill();
    await ann.sees({ status: "Nothing to save. No connection" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Not saved yet. No connection" });
    await loseFile(lab);
    await lab.start();
    await ann.sees({
      ...{ card: "80 80", status: "Needs your answer" },
      question: "Nobody can tell any more if a move to 280 180 was saved. The card is at 80 80",
    });

    const bob = await opensTab("bob");

    await bob.sees({ card: "80 80", status: "Nothing to save" });
    await bob.drags(20, 40);
    await bob.sees({ card: "100 120", status: "Saved" });
    await ann.sees({
      ...{ card: "100 120", status: "Needs your answer" },
      question: "Nobody can tell any more if a move to 280 180 was saved. The card is at 100 120",
    });
    await ann.digestsWait();
    await ann.clicks("Move it to 280 180");
    await ann.sees({
      ...{ card: "280 180", status: "Not saved yet. Do not close this tab" },
      question: "",
    });
    await ann.digestsGoOn(Infinity);
    await ann.sees({ card: "280 180", status: "Saved", question: "" });
    expect(placesIn(lab)).toEqual(["80 80", "100 120", "280 180"]);
    await ann.reloads();
    await ann.sees({ card: "280 180", status: "Nothing to save", question: "" });
  }),
);

test("a question stays when its answer cannot be kept", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await lab.kill();
    await ann.sees({ status: "Nothing to save. No connection" });
    await ann.drags(200, 100);
    await ann.sees({ status: "Not saved yet. No connection" });
    await loseFile(lab);
    await lab.start();
    await ann.sees({ card: "80 80", status: "Needs your answer" });
    await ann.endsAll();
    await ann.fillsDevice();
    await ann.clicks("Move it to 280 180");
    await ann.sees({
      ...{ card: "80 80", status: "Needs your answer" },
      question: "This tab could not keep a move to 280 180. The card is at 80 80",
    });
    await ann.reloads();
    await ann.sees({
      ...{ card: "80 80", status: "Needs your answer" },
      question: "Nobody can tell any more if a move to 280 180 was saved. The card is at 80 80",
    });
    expect(placesIn(lab)).toEqual(["80 80"]);
  }),
);

test(
  "a move is saved when the device is full before its answer",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.endsAll();

      const unlock = lockFile(lab);

      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Saving" });
      await ann.fillsDevice();
      unlock();
      await ann.sees({ card: "280 180", status: "Saved" });
      await ann.reloads();
      await ann.sees({ card: "280 180", question: "" });
      await ann.endsAll();
      await ann.drags(10, 20);
      await ann.sees({ card: "290 200", status: "Saved" });
      expect(placesIn(lab)).toEqual(["80 80", "280 180", "290 200"]);
    }),
);

test("a tab without storage says so", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ opensTab }) => {
    const ann = await opensTab("ann", blockStorage);

    await ann.sees({
      ...{ card: "nowhere", status: "The browser does not let this page keep your work" },
      question: "",
    });
    await ann.clicks("Load the page again");
  }),
);

test("a tab whose storage never answers says so", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ opensTab }) => {
    const ann = await opensTab("ann", stallStorage);

    await ann.sees({
      ...{ card: "nowhere", status: "The browser does not let this page keep your work" },
      question: "",
    });
    await ann.clicks("Load the page again");
    await ann.sees({ card: "80 80", status: "Nothing to save" });
  }),
);

test("a tab that cannot open a new core says so", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.losesCores();
    await lab.kill();
    await loseFile(lab);
    await lab.start();
    await ann.sees({ card: "80 80", status: "This page cannot show the canvas any more" });
    await ann.clicks("Load the page again");
    await ann.sees({ card: "80 80", status: "Nothing to save" });
  }),
);
