import { mkdtempDisposable } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test("sharing the origin retires the private cache and leaves device ink private", async () => {
  await using dir = await mkdtempDisposable(
    resolve(import.meta.dirname, "../../../.sanguine/cutover-"),
  );

  vi.stubEnv("NODE_ENV", "production");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const personal = await site(join(dir.path, "personal"), "private");
  expect(
    [...personal.assets.values()].some(({ body }) => Buffer.from(body).includes("/offline.js")),
  ).toBe(true);
  const shared = await site(join(dir.path, "shared"));
  const file = join(dir.path, "room.db");
  await using browser = await launchBrowser();
  const page = await browser.newPage();
  const other = await browser.newPage();
  page.setDefaultTimeout(8000);
  other.setDefaultTimeout(8000);
  const home = await rehearsal(file, personal.html, personal.assets);
  await using cleanup = new AsyncDisposableStack();
  cleanup.use(home);
  await page.goto(home.url);
  await page.locator("#controls:not([inert]) #tools").waitFor();
  await page.mouse.move(155, 250);
  await page.mouse.down();
  await page.mouse.move(195, 285);
  await page.mouse.up();
  await page.getByText("Saved on this device", { exact: true }).waitFor();
  const original = await picture(page);
  expect(original).toHaveLength(1);
  await expect
    .poll(() =>
      page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
    )
    .toBe("activated");
  expect(await page.evaluate(async () => !!(await caches.match("/")))).toBe(true);
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await home[Symbol.asyncDispose]();
  const room = cleanup.use(await rehearsal(file, shared.html, shared.assets, home.port));
  await joinRoom(page, room.url);
  await joinRoom(other, room.url);
  await expect
    .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())))
    .toBe(false);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);

  for (const visitor of [page, other]) {
    await visitor.getByText("Connected", { exact: true }).waitFor();
    expect(await picture(visitor)).toEqual([]);
  }

  await other.mouse.move(235, 260);
  await other.mouse.down();
  await other.mouse.move(265, 285);
  await other.mouse.up();
  await other.getByText("Saved", { exact: true }).waitFor();
  const live = await picture(other);
  expect(live).toHaveLength(1);
  await expect.poll(() => picture(page)).toEqual(live);
  await other.close();
  await page.goto("about:blank");
  await room[Symbol.asyncDispose]();
  const restored = cleanup.use(await rehearsal(file, personal.html, personal.assets, home.port));
  await page.goto(restored.url);
  await page.getByText("Saved on this device", { exact: true }).waitFor();
  expect(await picture(page)).toEqual(original);
});
