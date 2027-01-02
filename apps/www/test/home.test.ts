import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import type { Page } from "playwright";
import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { draw, marks, openHome, ready, status } from "./home-host.ts";
import { editTogether, sharedHome } from "./shared-home.ts";
import { openSharedPage } from "./shared-page.ts";
import { stationary } from "./website-frames.ts";
import { artwork, frame, staticHome } from "./website-home.ts";

test("two tabs on the first visit draw as one person", async () => {
  const { host, browser } = await openHome();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const [first, second] = await Promise.all([context.newPage(), context.newPage()]);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await first.route("**/profile/pass", async (route) => {
    started.resolve();
    await release.promise;
    await route.continue();
  });
  await first.goto(host.origin);
  await started.promise;
  await second.goto(host.origin);

  try {
    await second.waitForFunction(async () => {
      const { pending } = await navigator.locks.query();

      return pending?.some(({ name }) => name === "sanguine-visit");
    });
  } finally {
    release.resolve();
  }

  await Promise.all([ready(first), ready(second)]);
  await draw(first, 300);
  await expect.poll(() => marks(second).count()).toBe(1);
  await draw(second, 450);
  await expect.poll(() => marks(first).count()).toBe(2);

  const writers = await marks(first).evaluateAll((all) =>
    all.map((mark) => mark.getAttribute("data-writer")),
  );

  expect(writers[0]).toMatch(/^Visitor-/u);
  expect(writers[1]).toBe(writers[0]);
});

test("an undo refused by the device can be tried again", async () => {
  const page = await openSharedPage(`
    export async function openDrawing({ onChange }) {
      let marks = [];
      let full = true;
      return {
        loaded: Promise.resolve(), marks: () => marks, drags: () => new Map(),
        state: () => ({ why: null, isSaved: true, canEdit: true, you: "Visitor-00000000" }),
        unsaved: () => [], peers: () => [], here: () => [], close() {},
        showPresence() {}, showDrag() {},
        async save(_, ink) {
          marks = [{id: "a", writer: "Visitor-00000000", ink}];
          onChange();
        },
        async saveAll([{ink}]) {
          if (full) {
            full = false;
            throw new Error("Device full");
          }
          marks = [{...marks[0], ink}];
          onChange();
        }
      };
    }`);

  await page.evaluate(() => window.board.tool("pen"));
  await draw(page, 200);
  await page.keyboard.press("Control+z");
  await status(page, "Not saved");
  expect(await marks(page).count()).toBe(1);
  expect(await page.locator("#undo").isEnabled()).toBe(true);
  expect(await page.locator("#redo").isEnabled()).toBe(false);
  await page.keyboard.press("Control+z");
  await expect.poll(() => marks(page).count()).toBe(0);
});

test("undo takes back this tab’s strokes and leaves another person’s edits alone", async () => {
  const { visit } = await openHome();
  const ann = await visit(1280);
  const ben = await visit(1280);
  await Promise.all([ready(ann), ready(ben)]);
  await draw(ben, 300);
  await expect.poll(() => marks(ann).count()).toBe(1);
  const first = await marks(ann).getAttribute("data-mark");
  await draw(ann, 450);
  await ann.keyboard.press("Meta+z");
  await ready(ann);
  await expect.poll(() => marks(ann).count()).toBe(1);
  expect(await marks(ann).getAttribute("data-mark")).toBe(first);
  await ann.keyboard.press("Control+Shift+z");
  await expect.poll(() => marks(ben).count()).toBe(2);
  await ben.locator('[data-tool="eraser"]').click();
  await ben.mouse.click(540, 475);
  await expect.poll(() => marks(ann).count()).toBe(1);
  await ben.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => marks(ann).count()).toBe(2);
  const restoredBy = await marks(ann).last().getAttribute("data-writer");
  await ann.keyboard.press("Control+z");
  await ready(ann);
  expect(await marks(ann).count()).toBe(2);
  expect(await marks(ann).last().getAttribute("data-writer")).toBe(restoredBy);
  await ben.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => marks(ann).count()).toBe(1);
  expect(await marks(ann).getAttribute("data-mark")).toBe(first);
});

test("one undo takes back a whole selection and a new stroke ends redo", async () => {
  const { visit } = await openHome();
  const page = await visit(1280);
  await ready(page);
  await draw(page, 300);
  await draw(page, 450);
  await ready(page);
  await page.locator('[data-tool="select"]').click();
  await marks(page).first().press("Enter");
  await marks(page).last().press("Shift+Enter");
  await page.keyboard.press("Control+d");
  await expect.poll(() => marks(page).count()).toBe(4);
  await page.keyboard.press("Control+z");
  await expect.poll(() => marks(page).count()).toBe(2);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => marks(page).count()).toBe(4);
  await page.keyboard.press("Control+z");
  await page.locator('[data-tool="pen"]').click();
  await draw(page, 550);
  await ready(page);
  expect(await marks(page).count()).toBe(3);
  expect(await page.locator("#redo").isDisabled()).toBe(true);
});

test("the built homepage shares unfinished ink and keeps a visitor’s move in SQLite", async () => {
  const { host, browser, visit } = await openHome();
  const desktop = await visit(1280);
  const phone = await visit(390);

  if (browser.browserType().name() === "chromium") {
    await desktop.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await desktop.bringToFront();
    await desktop.locator("#share").click();
    expect(await desktop.evaluate(() => navigator.clipboard.readText())).toBe(`${host.origin}/`);
  }

  await sharedHome(desktop, phone, async () => {
    await host.kill();
    await host.start();

    return visit(900);
  });

  await host.kill();
  await desktop.locator("#save").filter({ hasText: "Offline" }).waitFor();
  await desktop.mouse.move(450, 480);
  await desktop.mouse.down();
  await desktop.mouse.move(630, 530, { steps: 8 });
  await desktop.mouse.up();
  await desktop.locator("[data-mark]").nth(1).waitFor();
  await desktop.locator("#save").filter({ hasText: "Offline · On device" }).waitFor();
  const profile = desktop.context();
  await desktop.close();
  await host.start();
  const back = await profile.newPage();
  await back.goto(host.origin);
  await back.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await expect
    .poll(() => back.locator("#recovery, #save").allTextContents())
    .toContainEqual(expect.stringMatching(/never sent/u));
  expect(await phone.locator("[data-mark]").count()).toBe(1);
  await back.getByRole("button", { name: "Send now" }).click();
  await phone.locator("[data-mark]").nth(1).waitFor();
  await back
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  await phone.reload();
  await phone
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  expect(await phone.locator("[data-mark]").count()).toBe(2);

  await editTogether(await visit(1280), phone, host);

  await back.route("**/profile/pass", (route) => route.fulfill({ status: 403 }));
  await back.reload();
  await expect
    .poll(() => back.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Reload to go on");
  expect(await back.locator("#controls[inert]").count()).toBe(1);
}, 120_000);

const art = (page: Page) => page.locator("#origin").innerHTML();

const position = (page: Page) =>
  marks(page)
    .locator("[data-ink]")
    .evaluate((path) => {
      const { x, y } = path.getBoundingClientRect();

      return [Math.round(x), Math.round(y)] as const;
    });

const writer = (page: Page) => marks(page).getAttribute("data-writer");

test("a failed drop reveals the other person's live drag", async () => {
  const { visit } = await openHome();
  const ann = await visit(1280);
  const ben = await visit(1280);
  const watching = await visit(1280);
  const pages = [ann, ben, watching];

  await Promise.all(pages.map(ready));
  const original = await art(watching);
  await draw(ann, 480);
  await ready(ann);
  await marks(watching).waitFor();
  const first = await writer(watching);
  expect(first).toBeTruthy();
  const [x, y] = await position(watching);

  for (const page of [ann, ben]) {
    await marks(page).waitFor();
    await page.locator('[data-tool="select"]').click();
    await page.mouse.move(540, 505);
    await page.mouse.down();
  }

  await ann.mouse.move(600, 465);
  await expect.poll(() => position(watching), { timeout: 5000 }).toEqual([x + 60, y - 40]);
  const second = [x - 50, y + 38];

  await ben.mouse.move(490, 543);
  await expect.poll(() => position(watching), { timeout: 5000 }).toEqual(second);
  expect(await writer(watching)).toBe(first);
  expect(await position(ann)).toEqual([x + 60, y - 40]);
  await ann.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      request.addEventListener("success", () => this.transaction.abort());

      return request;
    };
  });
  await ann.mouse.up();
  await ann.locator("#recovery").waitFor();
  await expect.poll(() => position(ann), { timeout: 5000 }).toEqual(second);
  expect(await writer(ann)).toBe(first);
  expect(await writer(watching)).toBe(first);
  await ben.mouse.up();
  await ready(ben);

  for (const page of pages) {
    await expect.poll(() => writer(page), { timeout: 5000 }).not.toBe(first);
    expect(await position(page)).toEqual(second);
    expect(await art(page)).toBe(original);
  }

  await watching.reload();
  await ready(watching);
  expect(await position(watching)).toEqual(second);
  expect(await writer(watching)).toBe(await writer(ben));
  expect(await ann.locator("#pending").innerText()).toBe("Unsaved change");
}, 60_000);

test("a page that is refused asks no more, and its waiting stroke stays", async () => {
  const { host, visit } = await openHome();
  const desktop = await visit(1280);
  const phone = await visit(900);
  let answer = 503;
  let asked = 0;

  await ready(desktop);
  await ready(phone);
  await host.kill();
  await status(desktop, "Offline");
  await draw(desktop, 480);
  await status(desktop, "Offline · On device");
  await desktop.route("**/profile/pass", async (route) => {
    asked += 1;
    await route.fulfill({ status: answer, body: "<!doctype html>" });
  });
  await host.start();

  for (const wrong of [503, 200]) {
    answer = wrong;
    asked = 0;
    await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0);
    await status(desktop, "Offline · On device");
  }

  answer = 403;
  await status(desktop, "Reload to go on");
  asked = 0;
  await desktop.waitForTimeout(5000);
  expect(asked, "it asks no more").toBe(0);
  expect(await desktop.locator("#controls[inert]").count()).toBe(1);
  expect(await marks(desktop).count(), "the work stays in sight").toBe(1);
  expect(await marks(phone).count()).toBe(0);

  await desktop.unroute("**/profile/pass");
  await desktop.reload();
  await marks(phone).waitFor();
  await ready(desktop);
  expect(await marks(phone).count(), "its own writer saves it").toBe(1);
}, 120_000);

test("the picture stays in its place when the drawing opens and turns, and nobody erases it", async () => {
  const { host, browser, visit } = await openHome();

  for (const width of [1280, 390]) {
    const still = await browser.newPage({
      ...{ ignoreHTTPSErrors: true, javaScriptEnabled: false },
      viewport: { width, height: 844 },
    });

    await still.goto(host.origin);

    const [paths, before] = [await staticHome(still), await frame(still, "#example")];
    const page = await visit(width);

    await ready(page);
    stationary(before, await frame(page), `opened at ${width}`);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.setViewportSize({ width, height: 844 });
    stationary(before, await frame(page), `turned back at ${width}`);
    await page.locator('[data-tool="eraser"]').click();

    for (const index of [0, 40]) {
      const box = await page.locator("#origin path").nth(index).boundingBox();

      await page.mouse.click((box?.x ?? 0) + 1, (box?.y ?? 0) + 1);
    }

    await ready(page);
    expect(await artwork(page)).toEqual(paths);
  }
}, 60_000);

test("a browser that has the old offline copy of the homepage drops it, and nothing else", async () => {
  const { browser } = await openHome();
  const script = await readFile(join(import.meta.dirname, "../public/offline.js"), "utf8");

  const site = createServer(({ url }, answer) => {
    answer.setHeader("Content-Type", url === "/offline.js" ? "text/javascript" : "text/html");
    answer.end(url === "/offline.js" ? script : "<!doctype html>");
  }).listen(0, "127.0.0.1");

  onTestFinished(() => void site.close());
  await once(site, "listening");

  const { port } = parse(object({ port: number() }), site.address());
  const page = await browser.newPage();

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.evaluate(async () => {
    await caches.open("sanguine-private-home:old");
    await caches.open("other");
    await navigator.serviceWorker.register("/offline.js");
  });
  await expect
    .poll(() =>
      page.evaluate(async () => ({
        caches: await caches.keys(),
        workers: (await navigator.serviceWorker.getRegistrations()).length,
      })),
    )
    .toEqual({ caches: ["other"], workers: 0 });
});
