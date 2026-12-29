import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vite-plus/test";

import { cleanUp, clientsIn, hasCard, lockFile, loseFile, refuseEdits, storedIn } from "./lab.ts";
import {
  blockStorage,
  evidence,
  hearNothing,
  hearTrapped,
  placesIn,
  saySavedAtDrop,
  stallStorage,
  textsIn,
  withPeople,
} from "./people.ts";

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

const cut = (text: string, length: number): string =>
  text.repeat(Math.ceil(length / text.length)).slice(0, length);

const texts = [
  cut("Мы вместе рисуем на одной доске. ", 301),
  cut("نحن نرسم معا على لوحة واحدة. ", 301),
  cut("אנחנו מציירים יחד על לוח אחד. ", 301),
  cut("我们在同一块画板上一起画画。", 700),
  cut("Élan créé à l’été ", 400),
  cut("🩸 👩‍🎨 ağ漢 ", 416),
];

test("everybody sees the letters of a long text", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");
    const bob = await opensTab("bob");

    await bob.sees({ card: "80 80", status: "Nothing to save" });

    for (const text of texts) {
      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.writes(text);
      await ann.sees({ text, status: "Saved" });
      await bob.sees({ text, status: "Nothing to save" });
      await ann.reloads();
      await ann.sees({ text, status: "Nothing to save" });
    }

    expect(textsIn(lab), "the texts in the file").toEqual(texts);
  }),
);

test(
  "a page says that the canvas is loading until it has loaded",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann", hearNothing);

      await ann.sees({ card: "nowhere", status: "Loading the canvas" });
      await lab.kill();
      await ann.sees({ card: "nowhere", status: "Loading the canvas. No connection" });
      expect(
        ann.statuses().filter((status) => status.startsWith("Nothing to save")),
        "what ann saw",
      ).toEqual([]);
    }),
);

test("a tab says saved only when the file has the move", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await hasCard(lab);

    const unlock = lockFile(lab);

    await ann.drags(200, 100);
    await ann.staysOpen();
    await ann.sees({ card: "280 180", status: "Saving" });
    unlock();
    await ann.sees({ card: "280 180", status: "Saved", question: "" });
    await ann.drags(10, 20);
    await ann.sees({ card: "290 200", status: "Saved" });
  }),
);

test(
  "a move to the same place is saved only when the file has that edit",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await hasCard(lab);

      const unlock = lockFile(lab);

      await ann.drags(0, 0);
      await ann.staysOpen();
      await ann.sees({ card: "80 80", status: "Saving" });
      unlock();
      await ann.sees({ card: "80 80", status: "Saved" });

      const allow = refuseEdits(lab);

      await ann.drags(0, 0);
      await ann.sees({
        ...{ card: "80 80", status: "Needs your answer" },
        question: "The server refused a move to 80 80",
      });
      allow();
      await ann.clicks("Drop it");
      await ann.sees({ card: "80 80", status: "Nothing to save", question: "" });
      await ann.drags(0, 0);
      await ann.sees({ card: "80 80", status: "Saved" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80", "80 80", "80 80"]);
    }),
);

test(
  "a move to the same place is not saved while the server is down",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await lab.kill();
      await ann.sees({ status: "Nothing to save. No connection" });
      await ann.drags(0, 0);
      await ann.sees({ card: "80 80", status: "Not saved yet. No connection" });
      await lab.start();
      await ann.sees({ card: "80 80", status: "Saved" });
    }),
);

test("moves to the same place are saved only together", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.digestsWait();
    await ann.drags(0, 0);
    await ann.drags(0, 0);
    await ann.digestsGoOn(1);
    await vi.waitFor(() => {
      if (placesIn(lab).length !== 2) {
        throw new Error("the file does not have the first move yet");
      }
    });
    await ann.grabs(0, 0);
    await ann.drops();
    await ann.digestsGoOn(Infinity);
    await ann.sees({ card: "80 80", status: "Saved" });
    expect(placesIn(lab), "the places in the file").toEqual(Array(4).fill("80 80"));
  }),
);

test(
  "a refused move that is tried again is saved only when the file has the new edit",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.drags(0, 0);
      await ann.sees({ card: "80 80", status: "Saved" });

      const allow = refuseEdits(lab);

      await ann.drags(0, 0);
      await ann.sees({
        ...{ card: "80 80", status: "Needs your answer" },
        question: "The server refused a move to 80 80",
      });
      allow();
      await ann.digestsWait();
      await ann.clicks("Move it to 80 80");
      await ann.sees({ card: "80 80", status: "Not saved yet. Do not close this tab" });
      await ann.digestsGoOn(Infinity);
      await ann.sees({ card: "80 80", status: "Saved", question: "" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80", "80 80", "80 80"]);
    }),
);

test(
  "a tab with a saved move does not call the move of a closed tab saved",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");
      const bob = await opensTab("bob");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await bob.sees({ card: "80 80", status: "Nothing to save" });
      await bob.drags(0, 0);
      await bob.sees({ card: "80 80", status: "Saved" });

      const unlock = lockFile(lab);

      await ann.drags(0, 0);
      await ann.sees({ card: "80 80", status: "Saving" });
      await lab.kill();
      unlock();
      await ann.closes();
      await bob.sees({ card: "80 80", status: "Saving. No connection" });
      await lab.start();
      await bob.sees({ card: "80 80", status: "Saved" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80", "80 80", "80 80"]);
    }),
);

test("a dropped move does not take an equal move along", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const unlock = lockFile(lab);

    await ann.drags(0, 0);
    await ann.sees({ card: "80 80", status: "Saving" });
    await ann.fillsDevice();
    await ann.drags(0, 0);
    await ann.sees({ question: "This tab could not keep a move to 80 80" });
    await ann.freesDevice();
    await ann.clicks("Drop it");
    await ann.sees({ status: "Saving", question: "" });
    unlock();
    await ann.sees({ card: "80 80", status: "Saved" });
    expect(placesIn(lab), "the places in the file").toEqual(["80 80", "80 80"]);
  }),
);

test("a move that a reload lost does not count", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.digestsWait();
    await ann.drags(0, 0);
    await ann.sees({ card: "80 80", status: "Not saved yet. Do not close this tab" });
    await ann.reloads();
    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(0, 0);
    await ann.sees({ card: "80 80", status: "Saved" });
    expect(placesIn(lab), "the places in the file").toEqual(["80 80", "80 80"]);
  }),
);

test("a move is saved also after the file was lost", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await lab.kill();
    await ann.sees({ status: "Saved. No connection" });
    await loseFile(lab);
    await lab.start();
    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(10, 20);
    await ann.sees({ card: "90 100", status: "Saved" });
    expect(placesIn(lab), "the places in the file").toEqual(["80 80", "90 100"]);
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
    await bob.sees({ card: "280 180" });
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

test.for([
  ["a drop that the device cannot keep goes back", "fails later"],
  ["a drop goes back also when the device throws at once", "throws at once"],
] as const)("%s", { timeout: limitMs }, ([, how], { task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saved" });
    await ann.fillsDevice(how);
    await ann.drags(50, 0);
    await ann.sees({
      ...{ card: "280 180", status: "Needs your answer" },
      question: "This tab could not keep a move to 330 180. The card is at 280 180",
    });
    await ann.reloads();
    await ann.sees({ card: "280 180", status: "Nothing to save" });
    await ann.drags(10, 20);
    await ann.sees({ card: "290 200", status: "Saved" });
    expect(clientsIn(lab).length, "client ids after a reload").toBe(1);
  }),
);

test("old moves of closed tabs wait for the person", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const early = [await opensTab("ann"), await opensTab("bob"), await opensTab("cat")];

    for (const person of early) {
      await person.sees({ card: "80 80", status: "Nothing to save" });
    }

    await lab.kill();

    for (const [index, person] of early.entries()) {
      await person.sees({ status: "Nothing to save. No connection" });
      await person.drags(10 + 10 * index, 0);
      await person.sees({ status: "Not saved yet. No connection" });
    }

    for (const person of early) {
      await person.closes();
    }

    await lab.start();

    const dan = await opensTab("dan");

    await dan.sees({ card: "80 80", status: "Needs your answer" });
    await dan.drags(200, 100);
    await dan.sees({ card: "280 180", status: "Needs your answer" });
    expect((await dan.answersAll("Drop it")).toSorted()).toEqual(
      ["90 80", "100 80", "110 80"]
        .map(
          (place) =>
            `A closed tab has a move to ${place} that was not saved. The card is at 280 180`,
        )
        .toSorted(),
    );
    await dan.sees({ card: "280 180", status: "Saved" });

    const eve = await opensTab("eve");

    await eve.sees({ card: "280 180", status: "Nothing to save", question: "" });
    expect(placesIn(lab), "the places in the file").toEqual(["80 80", "280 180"]);
  }),
);

test(
  "an open tab asks about an old move, and the next tab asks again",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");
      const bob = await opensTab("bob");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await bob.sees({ card: "80 80", status: "Nothing to save" });
      await lab.kill();
      await ann.sees({ status: "Nothing to save. No connection" });
      await ann.drags(10, 0);
      await ann.sees({ status: "Not saved yet. No connection" });
      await bob.sees({ status: "Nothing to save. No connection" });
      await bob.drags(20, 0);
      await bob.sees({ status: "Not saved yet. No connection" });
      await ann.closes();
      await bob.sees({
        ...{ card: "100 80", status: "Needs your answer. No connection" },
        question: "A closed tab has a move to 90 80 that was not saved. The card is at 100 80",
      });
      expect(await bob.enabled("Move it to 90 80")).toBe(false);
      expect(await bob.enabled("Drop it")).toBe(true);
      await bob.closes();
      await lab.start();

      const cat = await opensTab("cat");

      await cat.sees({ card: "80 80", status: "Needs your answer" });
      expect((await cat.answersAll("Drop it")).toSorted()).toEqual(
        ["90 80", "100 80"]
          .map(
            (place) =>
              `A closed tab has a move to ${place} that was not saved. The card is at 80 80`,
          )
          .toSorted(),
      );
      await cat.sees({ card: "80 80", status: "Nothing to save", question: "" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80"]);
    }),
);

test(
  "a page whose edit stopped the server says that its changes wait for a minute",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const question = "The server refused a move to 280 180. The card is at 80 80";
      const pause = "Your changes wait for a minute";
      const ann = await opensTab("ann", hearTrapped);

      await ann.sees({ card: "80 80", status: "Nothing to save" });

      const allow = refuseEdits(lab);

      await ann.drags(200, 100);
      await ann.sees({ card: "80 80", status: `Needs your answer. ${pause}`, question });
      allow();
      await ann.clicks("Drop it");
      await ann.sees({ card: "80 80", status: `Nothing to save. ${pause}`, question: "" });
      await ann.drags(50, 0);
      await ann.sees({ card: "130 80", status: `Not saved yet. ${pause}` });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80"]);
    }),
);

test(
  "a card under the hand stays there, and a cancelled drag shows what came meanwhile",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });

      const bob = await opensTab("bob");

      await bob.sees({ card: "80 80", status: "Nothing to save" });
      await ann.grabs(200, 100);
      await ann.sees({ card: "280 180", status: "Moving" });
      await bob.drags(10, 20);
      await bob.sees({ card: "90 100", status: "Saved" });
      await ann.sees({ card: "280 180", status: "Moving" });
      await ann.cancels();
      await ann.sees({ card: "90 100", status: "Nothing to save" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80", "90 100"]);
    }),
);

test("a move that a closed tab sent keeps its end", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const question = "The server refused a move to 280 180. The card is at 80 80";
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });

    const bob = await opensTab("bob");

    await bob.sees({ card: "80 80", status: "Nothing to save" });

    const allow = refuseEdits(lab);
    const unlock = lockFile(lab);

    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saving" });
    await ann.closes();
    unlock();
    await bob.sees({ card: "80 80", status: "Needs your answer", question });
    allow();
    await bob.reloads();
    await bob.sees({ card: "80 80", status: "Needs your answer", question });
    await bob.clicks("Move it to 280 180");
    await bob.sees({ card: "280 180", status: "Saved", question: "" });
    await bob.reloads();
    await bob.sees({ card: "280 180", status: "Nothing to save", question: "" });
  }),
);

test(
  "a question waits for its answer until the page has read the canvas",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const question = "The server refused a move to 280 180. The card is at 80 80";
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });

      const allow = refuseEdits(lab);

      await ann.drags(200, 100);
      await ann.sees({ card: "80 80", status: "Needs your answer", question });
      allow();
      expect(await ann.answering(), "a page that has read the canvas").toBe("can answer");
      await ann.reloads(hearNothing);
      await ann.sees({ card: "nowhere", status: "Needs your answer. Loading the canvas" });
      expect(await ann.answering(), "a page that has read nothing").toBe("waits");
      await ann.closes();

      const cat = await opensTab("cat");

      await cat.sees({ card: "80 80", status: "Needs your answer", question });
      await cat.clicks("Drop it");
      await cat.sees({ card: "80 80", status: "Nothing to save", question: "" });
    }),
);

test.for(["mouse", "keyboard"] as const)(
  "a press answers only the question that it began on, with the %s",
  { timeout: limitMs },
  (how, { task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const own = "This tab could not keep a move to 110 80. The card is at 80 80";

      const left = "A closed tab has a move to 230 80 that was not saved. The card is at 80 80";

      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });

      const bob = await opensTab("bob");

      await bob.sees({ card: "80 80", status: "Nothing to save" });
      await lab.kill();
      await ann.sees({ status: "Nothing to save. No connection" });
      await ann.drags(150, 0);
      await ann.sees({ card: "230 80", status: "Not saved yet. No connection" });
      await bob.sees({ status: "Nothing to save. No connection" });
      await bob.fillsDevice();
      await bob.drags(30, 0);
      await bob.sees({ card: "80 80", question: own });
      await bob.freesDevice();
      await bob.presses("Move it to 110 80", how);
      await ann.closes();
      await bob.sees({ card: "80 80", question: left });

      const focus = await bob.focus();

      await bob.digestsWait();
      await bob.releases(how);
      expect(await bob.question(), "the question after the press").toBe(left);
      await bob.digestsGoOn(Infinity);
      expect(await bob.answersAll("Drop it"), "the open questions").toEqual([left, own]);
      expect(focus, "the focus while the press goes on").toBe("nothing");
      await lab.start();
      await bob.sees({ card: "80 80", status: "Nothing to save", question: "" });
      expect(placesIn(lab), "the places in the file").toEqual(["80 80"]);
    }),
);

test(
  "a move of a closed tab that is in the file is never called unsaved",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });

      const bob = await opensTab("bob");

      await bob.sees({ card: "80 80", status: "Nothing to save" });
      await ann.stopsHearing();
      await ann.drags(200, 100);
      await bob.sees({ card: "280 180", status: "Nothing to save" });
      await ann.sees({ card: "280 180", status: "Saving" });
      expect(placesIn(lab)).toEqual(["80 80", "280 180"]);
      bob.statuses().length = 0;
      await ann.closes();
      await bob.sees({ card: "280 180", status: "Saved" });
      expect(bob.statuses()[0], "what bob sees first").toBe("Checking the work of a closed tab");
      expect(bob.statuses().filter((status) => status.includes("ot saved"))).toEqual([]);
      expect(placesIn(lab)).toEqual(["80 80", "280 180"]);
    }),
);

test("a sent move without an answer is not called unsaved", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await ann.stopsHearing();
    await ann.drags(200, 100);
    await ann.sees({ card: "280 180", status: "Saving" });
    await vi.waitFor(() => {
      if (placesIn(lab).at(-1) !== "280 180") {
        throw new Error("the file does not have the move yet");
      }
    });
    await lab.kill();
    await ann.sees({ card: "280 180", status: "Saving. No connection" });
    await loseFile(lab);
    await lab.start();
    await ann.reloads();
    await ann.sees({
      ...{ card: "80 80", status: "Needs your answer" },
      question: "Nobody can tell any more if a move to 280 180 was saved. The card is at 80 80",
    });
    await ann.clicks("Move it to 280 180");
    await ann.sees({ card: "280 180", status: "Saved", question: "" });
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

    const names = storedIn(lab).map(({ clientId, number }) => ({ clientId, number }));
    const [anns = "", bobs = "", cats = ""] = new Set(names.map(({ clientId }) => clientId));

    expect(names, "who saved what").toEqual([
      { clientId: anns, number: 1 },
      { clientId: anns, number: 2 },
      { clientId: bobs, number: 1 },
      { clientId: cats, number: 1 },
    ]);
  }),
);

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

test("a card that could not be created can be tried again", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensWaitingTab }) => {
    const ann = await opensWaitingTab("ann");

    await ann.sees({ card: "nowhere", status: "Not saved yet. Do not close this tab" });

    const allow = refuseEdits(lab);

    await ann.digestsGoOn(Infinity);
    await ann.sees({
      ...{ card: "nowhere", status: "Needs your answer" },
      question: "The server refused the card",
    });
    allow();
    await ann.clicks("Try again");
    await ann.sees({ card: "80 80", status: "Nothing to save" });
    expect(placesIn(lab)).toEqual(["80 80"]);
  }),
);

test("a false saved after the last look is not missed", { timeout: limitMs }, async () => {
  await expect(
    withPeople("planted lie", async ({ opensTab }) => {
      const ann = await opensTab("ann", saySavedAtDrop);

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.drags(0, 0);
    }),
  ).rejects.toThrow('why ann sees "Saved"');
  await rm(join(evidence, "planted-lie"), { recursive: true });
});

test("a device with an open edit is waited for", { timeout: limitMs }, ({ task }) =>
  withPeople(task.name, async ({ lab, opensTab }) => {
    const ann = await opensTab("ann");

    await ann.sees({ card: "80 80", status: "Nothing to save" });
    await lab.kill();
    await ann.sees({ status: "Nothing to save. No connection" });
    await ann.drags(200, 100);
    await ann.sees({ status: "Not saved yet. No connection" });

    let hasEnded = false;

    const ending = ann.endsAll().then(() => {
      hasEnded = true;
    });

    await ann.question();
    await ann.question();
    expect(hasEnded, "the end while the move waits").toBe(false);
    await lab.start();
    await ending;
    await ann.sees({ card: "280 180", status: "Saved" });
  }),
);

test("a failure keeps what the tabs saw, sent and stored", { timeout: limitMs }, async () => {
  const folder = join(evidence, "planted-failure");

  await expect(
    withPeople("planted failure", async ({ lab, opensTab }) => {
      const ann = await opensTab("ann");

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Saved" });
      await lab.pauses(1500);
      throw new Error("planted");
    }),
  ).rejects.toThrow(`planted\nWhat the tabs saw, sent and stored is in ${folder}`);

  const read = (file: string) => readFile(join(folder, file), "utf8");

  expect(await readdir(folder)).toEqual(
    expect.arrayContaining([
      "seen-by-ann.png",
      "seen.txt",
      "server.txt",
      "storage",
      "stored.txt",
      "wire.txt",
    ]),
  );
  expect(await read("seen.txt")).toContain('ann sees the card at 280 180, "Saved"');
  expect(await read("wire.txt")).toMatch(/ann -> edit \S+2\n[^]+ann <- entry 2 is \S+2\n/u);
  expect(await read("server.txt")).toMatch(
    /^[^]* +\d+ ms {2}until now, the server stood still for \d{4} ms\n[^]*after the failure, the server answered after \d+ ms\n$/u,
  );
  expect(await read("stored.txt")).toMatch(/^2 {2}\S+2 {2}\{"x":280,"y":180\}$/mu);
  await rm(folder, { recursive: true });
});
