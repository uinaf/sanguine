import { chromium, type Page } from "playwright";
import { afterEach, expect, test } from "vite-plus/test";

import { cleanUp, clientsIn, type Lab, later, namesIn, newLab } from "./lab.ts";

const limitMs = 60_000;

afterEach(cleanUp);

async function openLab(): Promise<{ lab: Lab; page: Page }> {
  const lab = await newLab();
  const browser = await chromium.launch();

  later(() => browser.close());
  await lab.start();

  const page = await browser.newPage();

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

const editsOfOne = (count: number): Array<string> =>
  Array.from({ length: count }, (_, at) => `client 1, edit ${at + 1}`);

test(
  "who leaves and comes back in one moment goes on with one record",
  async () => {
    const { lab, page } = await openLab();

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
    expect(await read(page, "status")).toBe("offline, 2 waiting");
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
