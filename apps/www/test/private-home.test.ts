import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

let folder: string;

beforeAll(async () => {
  const cwd = join(import.meta.dirname, "..");
  folder = await mkdtemp(join(cwd, ".private-"));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "" },
  });

  return () => rm(folder, { recursive: true, force: true });
});

async function visit() {
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 844 },
    serviceWorkers: "block",
  });

  await context.route("https://sanguine.build/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    await route.fulfill({ path: join(folder, pathname === "/" ? "index.html" : pathname) });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  const saved = () => page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();

  const ready = () => page.locator("#controls:not([inert]) #tools").waitFor();

  const places = () =>
    page
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

  async function drag(from: [number, number], to: [number, number]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  }

  await page.goto("https://sanguine.build/");
  await ready();
  await page.locator('[data-tool="pen"]').click();
  await drag([400, 300], [500, 300]);
  await drag([400, 360], [500, 360]);
  await saved();

  return { page, saved, ready, places, drag };
}

test("the built private homepage moves selected strokes together, and one undo takes that back", async () => {
  const { page, saved, ready, places, drag } = await visit();
  const before = await places();

  expect(before).toEqual(["translate(0 0)", "translate(0 0)"]);
  await page.locator('[data-tool="select"]').click();
  await drag([370, 270], [530, 390]);
  expect(await page.locator('[data-mark][aria-pressed="true"]').count()).toBe(2);
  await drag([450, 300], [490, 320]);

  const moved = await places();

  expect(moved[0]).not.toBe(before[0]);
  expect(moved[1]).toBe(moved[0]);
  await saved();
  await page.reload();
  await ready();
  expect(await places()).toEqual(moved);

  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(before);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(moved);

  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");
  await page.locator("[data-mark]").last().press("Shift+Enter");

  for (let i = 0; i < 20; i++) {
    await page.keyboard.down("ArrowRight");
  }

  const nudged = await places();

  expect(nudged).not.toEqual(moved);
  expect(nudged[1]).toBe(nudged[0]);
  await page.keyboard.up("ArrowRight");
  await saved();
  expect(await places()).toEqual(nudged);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(moved);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(nudged);
});

test("a keyboard undo waits for a held move and survives retry if the move fails", async () => {
  const { page, saved, places } = await visit();

  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");
  await page.locator("[data-mark]").last().press("Shift+Enter");
  await page.keyboard.press("ArrowDown");
  await saved();

  const before = await places();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-mark"));
  const focus = await focused();

  expect(before).toEqual(["translate(0 1)", "translate(0 1)"]);
  expect(focus).toBeTruthy();

  async function holdWrites() {
    const release = await page.evaluateHandle(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("sanguine-personal");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });

      const store = db.transaction("drawing", "readwrite").objectStore("drawing");
      let isHeld = true;

      await new Promise<void>((resolve) => {
        const spin = () => {
          resolve();

          if (isHeld) {
            store.get("home").onsuccess = spin;
          } else {
            db.close();
          }
        };

        store.get("home").onsuccess = spin;
      });

      return () => {
        isHeld = false;
      };
    });

    return () => release.evaluate((open) => open());
  }

  async function moveAndUndo(isHeld: boolean) {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down("ArrowRight");
    }

    if (!isHeld) {
      await page.keyboard.up("ArrowRight");
    }

    await page.keyboard.down("Control");
    await page.keyboard.down("z");
    await page.keyboard.down("z");
    await page.keyboard.up("z");
    await page.keyboard.up("Control");
    await page.keyboard.up("ArrowRight");
    expect(await page.locator("#save").textContent()).toBe("Saving…");
    expect(await page.locator("#undo").isDisabled()).toBe(true);
  }

  const moved = ["translate(3 1)", "translate(3 1)"];

  for (const isHeld of [true, false]) {
    const release = await holdWrites();
    await moveAndUndo(isHeld);
    await release();
    await saved();
    expect(await places(), isHeld ? "while held" : "after release").toEqual(before);
    expect(await focused()).toBe(focus);
    await page.keyboard.press("Control+Shift+z");
    await page.locator("#redo:disabled").waitFor({ state: "attached" });
    await saved();
    expect(await places()).toEqual(moved);
    await page.keyboard.press("Control+z");
    await page.locator("#redo:enabled").waitFor();
    expect(await places()).toEqual(before);
  }

  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      this.transaction.abort();

      return request;
    };
  });
  const release = await holdWrites();
  await moveAndUndo(true);
  await release();
  await page.locator("#retry:enabled").waitFor();
  expect(await page.locator("#save").textContent()).toBe("Not saved");
  expect(await places()).toEqual(before);
  await page.keyboard.press("Control+z");
  expect(await places()).toEqual(before);
  await page.locator("#retry").click();
  await saved();
  expect(await places()).toEqual(before);
  await page.locator("#redo").click();
  await saved();
  expect(await places()).toEqual(moved);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(before);
});
