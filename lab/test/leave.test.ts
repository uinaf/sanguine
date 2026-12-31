import { setTimeout as sleep } from "node:timers/promises";

import type { Page } from "playwright";
import { afterEach, expect, test } from "vite-plus/test";

import { browserName } from "../../tools/browser.ts";
import { launchBrowser } from "../../tools/launch.ts";
import { lookMs } from "../../packages/client/src/budget.ts";
import { readEntries } from "../../packages/core/test/words.ts";
import { bytesIn, cleanUp, clientsIn, type Lab, later, namesIn, newLab } from "./lab.ts";
import { placesIn, withPeople } from "./people.ts";
import { holdThroughReload, traceReopen } from "./reopen.ts";

const limitMs = 60_000;

afterEach(cleanUp);

async function openLab(env?: Record<string, string>): Promise<{ lab: Lab; page: Page }> {
  const lab = await newLab(undefined, undefined, env);
  const browser = await launchBrowser();

  later(() => browser.close());
  await lab.start();

  const page = await (await browser.newContext()).newPage();

  await page.goto(`http://127.0.0.1:${lab.port}/leave`);

  return { lab, page };
}

const read = (page: Page, id: string): Promise<string> => page.locator(`#${id}`).innerText();

const says = (page: Page, wanted: string): Promise<void> =>
  expect.poll(() => read(page, "status"), { timeout: 15_000 }).toBe(wanted);

async function clicks(page: Page, button: string): Promise<void> {
  const before = Number(await page.locator("body").getAttribute("data-clicks"));

  await page.locator(`#${button}`).click();
  await expect
    .poll(() => page.locator("body").getAttribute("data-clicks"), { timeout: 15_000 })
    .toBe(String(before + 1));
}

function editsIn(lab: Lab): Array<string> {
  const clients = clientsIn(lab);

  return namesIn(lab).map((name) => {
    const [client = "", number = ""] = name.split("/");

    return `client ${clients.indexOf(client) + 1}, edit ${number}`;
  });
}

const authorsIn = (lab: Lab): Array<string | undefined> =>
  readEntries(bytesIn(lab)).map(({ writers: [author] }) => author?.id);

const editsOfOne = (count: number): Array<string> =>
  Array.from({ length: count }, (_, at) => `client 1, edit ${at + 1}`);

test(
  "who leaves and comes back in one moment goes on with one record",
  async ({ task, onTestFailed }) => {
    const { lab, page } = await openLab();
    const trace = await traceReopen(page, task.name);

    onTestFailed(trace.save);

    await clicks(page, "open");
    await says(page, "live");
    await clicks(page, "move");
    await says(page, "live, 1 saved");

    for (const count of [2, 3, 4]) {
      await clicks(page, "again");
      expect(await read(page, "problem")).toBe("");
      await expect.poll(() => read(page, "status"), { timeout: 15_000 }).toMatch(/^live/u);
      expect(clientsIn(lab).length, "client ids").toBe(1);
      await expect.poll(() => editsIn(lab), { timeout: 15_000 }).toEqual(editsOfOne(count));
    }
  },
  limitMs,
);

test(
  "the same record gets a new client id while the old socket is still open",
  async ({ task, onTestFailed }) => {
    const { lab, page } = await openLab();
    const trace = await traceReopen(page, task.name);

    onTestFailed(trace.save);
    await clicks(page, "open");
    await says(page, "live");
    await clicks(page, "move");
    await says(page, "live, 1 saved");
    await page.evaluate(() => {
      const { close } = WebSocket.prototype;

      WebSocket.prototype.close = function (...args) {
        WebSocket.prototype.close = close;
        addEventListener("finish close", () => close.apply(this, args), { once: true });
      };
    });
    await clicks(page, "again");
    await says(page, "live, 1 saved");
    expect(trace.lines.join("\n")).toMatch(/granted R1.*granted R1.*hello C1.*welcome C2/su);
    expect(clientsIn(lab)).toHaveLength(2);
    expect(editsIn(lab).toSorted()).toEqual(["client 1, edit 1", "client 2, edit 1"]);
    await page.evaluate(() => dispatchEvent(new Event("finish close")));
  },
  limitMs,
);

test(
  "a page takes a new record when the old lock stays held through the deadline",
  async ({ task, onTestFailed }) => {
    const { lab, page } = await openLab();
    const trace = await traceReopen(page, task.name);

    onTestFailed(trace.save);
    await clicks(page, "open");
    await says(page, "live");
    await page.evaluate(() => {
      const record = sessionStorage.getItem("sanguine leave");
      const held = Promise.withResolvers<void>();

      addEventListener("release record", () => held.resolve(), { once: true });
      void navigator.locks.request(`sanguine tab ${record}`, () => held.promise);
    });
    await clicks(page, "again");
    await says(page, "live");
    expect(trace.lines.join("\n")).toMatch(
      /resume R1.*timeout R1.*granted R2.*hello none.*welcome C2/su,
    );
    await page.evaluate(() => dispatchEvent(new Event("release record")));
    await says(page, "live, 1 left");
    expect(clientsIn(lab)).toHaveLength(2);
    expect(editsIn(lab)).toEqual([]);
  },
  limitMs,
);

test(
  "a page waits for its last write before it asks for the lock again",
  async ({ task, onTestFailed }) => {
    const { lab, page } = await openLab();
    const trace = await traceReopen(page, task.name);

    onTestFailed(trace.save);
    await clicks(page, "open");
    await says(page, "live");
    await page.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (...args) {
        const result = put.apply(this, args);

        if (this.name === "tabs" && args[1] === sessionStorage.getItem("sanguine leave")) {
          IDBObjectStore.prototype.put = put;
          let waiting = true;

          const keepOpen = () => {
            if (waiting) {
              this.count().addEventListener("success", keepOpen);
            }
          };

          addEventListener("finish write", () => {
            waiting = false;
          });
          this.transaction.addEventListener("complete", () => console.debug("write complete"));
          keepOpen();
          console.debug("write pending");
        }

        return result;
      };
    });

    await Promise.all([
      clicks(page, "again"),
      page
        .waitForEvent("console", (message) => message.text() === "write pending")
        .then(async () => {
          await page.evaluate(() => dispatchEvent(new Event("finish write")));
        }),
    ]);
    await says(page, "live, 1 saved");
    expect(trace.lines.join("\n")).toMatch(
      /write pending.*write complete.*resume R1.*granted R1/su,
    );
    expect(clientsIn(lab)).toHaveLength(1);
    expect(editsIn(lab)).toEqual(editsOfOne(1));
  },
  limitMs,
);

test(
  "a reload that cannot lock its record leaves the move for the person",
  { timeout: limitMs },
  ({ task }) =>
    withPeople(task.name, async ({ lab, opensTab }) => {
      const ann = await opensTab("ann", holdThroughReload);

      await ann.sees({ card: "80 80", status: "Nothing to save" });
      await lab.kill();
      await ann.sees({ status: "Nothing to save. No connection" });
      await ann.drags(200, 100);
      await ann.sees({ card: "280 180", status: "Not saved yet. No connection" });
      await lab.start();
      await ann.reloads();
      await ann.sees({
        card: "80 80",
        status: "Needs your answer",
        question: "A closed tab has a move to 280 180 that was not saved. The card is at 80 80",
      });
      expect(clientsIn(lab)).toHaveLength(2);
      expect(placesIn(lab)).toEqual(["80 80"]);
      await ann.clicks("Move it to 280 180");
      await ann.sees({ card: "280 180", status: "Saved", question: "" });
      expect(placesIn(lab)).toEqual(["80 80", "280 180"]);
      expect(editsIn(lab).toSorted()).toEqual(["client 1, edit 1", "client 2, edit 1"]);
    }),
);

test(
  "who comes back without a server sees the unsent work at once, and it goes out later",
  async () => {
    const { lab, page } = await openLab();

    await clicks(page, "open");
    await says(page, "live");
    await clicks(page, "move");
    await says(page, "live, 1 saved");
    await lab.kill();
    await says(page, "offline, 1 saved");
    await clicks(page, "move");
    await clicks(page, "move");
    await clicks(page, "leave");
    expect(await read(page, "status")).toBe("closed");
    await clicks(page, "open");
    expect(await read(page, "status")).toMatch(/^(?:hello|offline), 2 waiting$/u);
    await lab.start();
    await says(page, "live, 2 saved");
    expect(clientsIn(lab).length, "client ids").toBe(1);
    expect(editsIn(lab)).toEqual(editsOfOne(3));
  },
  limitMs,
);

test(
  "a page that cannot keep its name holds no lock, and opens once it can",
  async () => {
    const { page } = await openLab();

    await page.evaluate(() => {
      const { setItem } = Storage.prototype;

      Storage.prototype.setItem = () => {
        Storage.prototype.setItem = setItem;
        throw new Error("the session is full");
      };
    });
    await clicks(page, "open");
    expect(await read(page, "problem")).toBe("the browser does not let this page keep its work");
    expect(await page.evaluate(async () => (await navigator.locks.query()).held?.length)).toBe(0);
    await clicks(page, "open");
    await says(page, "live");
  },
  limitMs,
);

test.runIf(browserName() === "chromium")(
  "in Chromium, a really full disk refuses one edit, and loses none that it has",
  async () => {
    const { lab, page } = await openLab();
    const session = await page.context().newCDPSession(page);
    const origin = `http://127.0.0.1:${lab.port}`;

    await session.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 400_000 });
    await clicks(page, "open");
    await says(page, "live");
    await lab.kill();
    await says(page, "offline");

    let kept = -1;

    while ((await read(page, "problem")) === "" && kept < 100) {
      await clicks(page, "large");
      kept += 1;
    }

    expect(kept, "what fits").toBeGreaterThan(0);
    expect(await read(page, "problem")).toBe("the device did not keep the edit");
    await says(page, `offline, 1 refused, ${kept} waiting`);

    await clicks(page, "leave");
    await clicks(page, "open");
    await says(page, `offline, ${kept} waiting`);
    await lab.start();
    await says(page, `live, ${kept} saved`);
    await clicks(page, "move");
    await says(page, `live, ${kept + 1} saved`);
    expect(editsIn(lab)).toEqual(editsOfOne(kept + 1));
  },
  limitMs,
);

test(
  "a note does not count beside a record that an older page wrote",
  async () => {
    const { page } = await openLab();

    await clicks(page, "older");
    expect(await read(page, "problem")).toBe("");
    expect(await read(page, "status")).toBe("kept 1 sent, then kept 2 open");
  },
  limitMs,
);

test(
  "what was read while a write went on is written again as a whole",
  async () => {
    const { page } = await openLab();

    await clicks(page, "meanwhile");
    expect(await read(page, "problem")).toBe("");
    expect(await read(page, "status")).toBe("kept 1 sent");
  },
  limitMs,
);

test(
  "writes of one record that overlap leave the last one, with its own steps",
  async () => {
    const { page } = await openLab();

    await clicks(page, "overlap");
    expect(await read(page, "problem")).toBe("");
    expect(await read(page, "status")).toBe("kept 1 sent");
  },
  limitMs,
);

test(
  "a second part of the page cannot open the same canvas, and hears why",
  async () => {
    const { page } = await openLab();

    await clicks(page, "open");
    await says(page, "live");
    await clicks(page, "twice");
    expect(await read(page, "problem")).toBe(
      "This page has the canvas leave open already. Use that one, or close it first.",
    );
    await clicks(page, "leave");
    await clicks(page, "open");
    await says(page, "live");
  },
  limitMs,
);

test(
  "who signs in after somebody else neither sees nor sends their unsent work",
  async () => {
    const visitor = { SANGUINE_VISITOR: "ann" };
    const { lab, page } = await openLab(visitor);

    const comesBackAs = async (person: string) => {
      await lab.kill();
      visitor.SANGUINE_VISITOR = person;
      await clicks(page, "leave");
      await lab.start();
      await clicks(page, "open");
    };

    await clicks(page, "open");
    await says(page, "live");
    await lab.kill();
    await says(page, "offline");
    await clicks(page, "move");
    await says(page, "offline, 1 waiting");

    await comesBackAs("bob");
    await says(page, "live");
    await clicks(page, "move");
    await says(page, "live, 1 saved");
    expect(authorsIn(lab)).toEqual(["bob"]);
    expect(await read(page, "problem")).toBe("");

    await comesBackAs("ann");
    await says(page, "live, 1 left");
    expect(authorsIn(lab)).toEqual(["bob"]);
  },
  limitMs,
);

const damage = (person: string | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    const opening = indexedDB.open("sanguine leave");

    opening.addEventListener("error", () => {
      reject(new Error("the device does not open", { cause: opening.error }));
    });
    opening.addEventListener("success", () => {
      const writing = opening.result.transaction("tabs", "readwrite");
      const reading = writing.objectStore("tabs").openCursor();

      reading.addEventListener("success", () => {
        const cursor = reading.result;

        if (cursor === null) {
          return;
        }

        if (cursor.value.edits?.length > 0) {
          const { person: _, edits, ...rest } = cursor.value;
          const [first] = edits;

          cursor.update({
            ...rest,
            ...(person === undefined ? null : { person }),
            edits: [{ ...first, edit: new Uint8Array([255, 255]) }],
          });
        }

        cursor.continue();
      });
      writing.addEventListener("complete", () => {
        opening.result.close();
        resolve();
      });
    });
  });

test.each([
  { left: "ann", now: "ann", status: "live, a closed tab cannot be read", problem: /^$/u },
  { left: "ann", now: "bob", status: "live", problem: /^$/u },
  {
    ...{ left: undefined, now: "ann", status: "live" },
    problem: /does not say whose work it is, so it stays on the device$/u,
  },
])(
  "a closed tab left work of $left that nobody can read, and $now opens the canvas",
  async ({ left, now, status, problem }) => {
    const visitor = { SANGUINE_VISITOR: "ann" };
    const { lab, page } = await openLab(visitor);

    await clicks(page, "open");
    await says(page, "live");
    await lab.kill();
    await says(page, "offline");
    await clicks(page, "move");
    await says(page, "offline, 1 waiting");
    await page.evaluate(damage, left);
    visitor.SANGUINE_VISITOR = now;
    await page.close();
    await lab.start();

    const next = await page.context().newPage();

    await next.goto(`http://127.0.0.1:${lab.port}/leave`);
    await clicks(next, "open");
    await says(next, status);
    await sleep(2 * lookMs);
    expect(await read(next, "status")).toBe(status);
    await expect.poll(() => read(next, "problem"), { timeout: 15_000 }).toMatch(problem);
    expect(await read(next, "status")).toBe(status);
  },
  limitMs,
);
