import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright";
import { afterAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, openRestricted, signedIn } from "./restricted-host.ts";
import { sharedHome } from "./shared-home.ts";

let built: Promise<string> | undefined;

afterAll(async () => {
  if (built) {
    await rm(await built, { recursive: true, force: true });
  }
});

async function build() {
  const cwd = join(import.meta.dirname, "..");
  const folder = await mkdtemp(join(cwd, ".shared-"));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "restricted" },
  });

  return folder;
}

async function openHome() {
  built ??= build();
  const host = await openRestricted(undefined, await built);
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  async function visit(email: string, width: number, exp?: number) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width, height: 844 },
      hasTouch: width === 390,
    });

    const signed = assertionFor(email, exp === undefined ? {} : { exp });
    await context.addCookies([signedIn(host.origin, signed)]);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    expect((await page.goto(host.origin))?.status()).toBe(200);

    return page;
  }

  return { host, browser, visit };
}

test("the built homepage shares unfinished ink and keeps a visitor’s move in SQLite", async () => {
  const { host, browser, visit } = await openHome();
  const desktop = await visit("ann@example.org", 1280);
  const phone = await visit("ben@example.org", 390);

  if (browser.browserType().name() === "chromium") {
    await desktop.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await desktop.bringToFront();
    await desktop.locator("#share").click();
    expect(await desktop.evaluate(() => navigator.clipboard.readText())).toBe(`${host.origin}/`);
  }

  await sharedHome(desktop, phone, async () => {
    await host.kill();
    await host.start();

    return visit("ann@example.org", 900);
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

  const profileCookie =
    (await profile.cookies(host.origin)).find(
      (cookie) => cookie.name === "__Host-sanguine-profile",
    ) ?? expect.fail("missing profile");

  await back.route("**/profile/pass", async (route) => {
    const exp = Math.floor(Date.now() / 1000) - 1;
    const signed = assertionFor("ann@example.org", { exp, iat: exp - 60, nbf: exp - 60 });

    const answer = await host.ask("/profile/pass", {
      method: "POST",
      signed,
      cookie: `${profileCookie.name}=${profileCookie.value}`,
      headers: { Origin: host.origin },
    });

    expect(answer.status).toBe(403);
    await route.fulfill({
      status: answer.status ?? expect.fail("missing status"),
      body: answer.text,
    });
  });
  await back.reload();
  await expect
    .poll(() => back.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Access denied · Reload to sign in");
  expect(await back.locator("#controls[inert]").count()).toBe(1);

  await phone.route("**/profile/pass", (route) =>
    route.fulfill({
      status: route.request().headers()["x-requested-with"] === "XMLHttpRequest" ? 401 : 503,
    }),
  );
  await phone.reload();
  await expect
    .poll(() => phone.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Reload to sign in");
  expect(await phone.locator("#controls[inert]").count()).toBe(1);
}, 120_000);

const profileName = "__Host-sanguine-profile";
const marks = (page: Page) => page.locator("#paper [data-mark]");

const status = (page: Page, text: string) =>
  expect.poll(() => page.locator("#save").innerText(), { timeout: 20_000 }).toBe(text);

async function ready(page: Page) {
  await page.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await status(page, "Saved");
}

async function draw(page: Page, y: number) {
  await page.mouse.move(450, y);
  await page.mouse.down();
  await page.mouse.move(630, y + 50, { steps: 8 });
  await page.mouse.up();
}

async function interceptPass(page: Page) {
  let answer: number | undefined;
  let asked = 0;

  await page.route("**/profile/pass", async (route) => {
    asked += 1;
    await (answer === undefined ? route.continue() : route.fulfill({ status: answer }));
  });

  return {
    asked: () => asked,
    answer(status: number | undefined) {
      answer = status;
      asked = 0;
    },
  };
}

async function openExpired() {
  const home = await openHome();
  const desktop = await home.visit("ann@example.org", 1280);
  const phone = await home.visit("ben@example.org", 900);
  await ready(desktop);
  await ready(phone);
  const pass = await interceptPass(desktop);
  await home.host.kill();
  await status(desktop, "Offline");
  await draw(desktop, 480);
  await status(desktop, "Offline · On device");
  pass.answer(503);
  await home.host.start();
  await expect.poll(pass.asked, { timeout: 20_000 }).toBeGreaterThan(0);
  await status(desktop, "Offline · On device");
  pass.answer(401);
  await status(desktop, "Reload to sign in");
  await ready(phone);
  expect(await desktop.locator("#controls[inert]").count()).toBe(1);
  expect(await marks(desktop).count()).toBe(1);
  expect(await marks(phone).count()).toBe(0);

  return { ...home, desktop, phone, pass };
}

test("a new sign-in elsewhere saves a waiting stroke once, without a reload", async () => {
  const { desktop, phone, pass } = await openExpired();
  const id = await marks(desktop).getAttribute("data-mark");
  pass.answer(undefined);
  await ready(desktop);
  await marks(phone).waitFor();

  for (const page of [desktop, phone]) {
    await page.reload();
    await ready(page);
    expect(await marks(page).count()).toBe(1);
    expect(await marks(page).getAttribute("data-mark")).toBe(id);
  }
}, 120_000);

test("a page never goes on as somebody else after its sign-in ended", async () => {
  const { host, desktop, phone, pass } = await openExpired();
  const context = desktop.context();
  const own = (await context.cookies(host.origin)).filter(({ name }) => name === profileName);
  expect(own).toHaveLength(1);
  await context.clearCookies({ name: profileName });
  const other = await context.newPage();
  await other.goto(host.origin);
  await ready(other);
  expect(await marks(other).count()).toBe(0);

  pass.answer(undefined);
  await expect.poll(pass.asked, { timeout: 20_000 }).toBe(1);
  await desktop.waitForTimeout(5000);
  expect(pass.asked(), "it asks no more").toBe(1);
  await status(desktop, "Reload to sign in");
  expect(await desktop.locator("#controls[inert]").count()).toBe(1);
  expect(await marks(desktop).count(), "the work stays in sight").toBe(1);
  expect(await marks(phone).count()).toBe(0);

  await other.close();
  await context.addCookies(own);
  await desktop.reload();
  await marks(phone).waitFor();
  await ready(desktop);
  expect(await marks(phone).count(), "its own writer saves it").toBe(1);
}, 120_000);

test("a refusal after a sign-in that ended is final", async () => {
  const { desktop, phone, pass } = await openExpired();
  pass.answer(403);
  await status(desktop, "Access denied · Reload to sign in");
  await desktop.waitForTimeout(5000);
  expect(pass.asked(), "it asks no more").toBe(1);
  expect(await desktop.locator("#controls[inert]").count()).toBe(1);
  expect(await marks(desktop).count()).toBe(1);
  expect(await marks(phone).count()).toBe(0);
}, 120_000);

test("a page stays connected while its old pass still counts", async () => {
  const { host, visit } = await openHome();
  const phone = await visit("ben@example.org", 900);
  await ready(phone);
  const exp = Math.floor(Date.now() / 1000) + 30;
  const desktop = await visit("ann@example.org", 1280, exp);
  await ready(desktop);
  const pass = await interceptPass(desktop);
  pass.answer(401);
  await expect.poll(pass.asked, { timeout: 20_000 }).toBeGreaterThan(0);
  await status(desktop, "Reload to sign in");
  await draw(phone, 480);
  await marks(desktop).waitFor({ timeout: 5000 });
  expect(Date.now(), "the old pass still counts").toBeLessThan(exp * 1000);

  await desktop.context().addCookies([signedIn(host.origin, assertionFor("ann@example.org"))]);
  pass.answer(undefined);
  await ready(desktop);
  await draw(desktop, 560);
  await marks(phone).nth(1).waitFor();
}, 120_000);

test("a 401 that comes after a newer pass changes nothing", async () => {
  const { visit } = await openHome();
  const page = await visit("ann@example.org", 1280);
  await ready(page);
  const late = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  let asked = 0;

  await page.route("**/profile/pass", async (route) => {
    asked += 1;

    if (asked > 1) {
      await route.continue();

      return;
    }

    await late.promise;
    await route.fulfill({ status: 401 });
    ended.resolve();
  });
  await page.clock.install();
  await page.reload();
  await expect.poll(() => asked).toBe(1);
  await page.clock.fastForward(31_000);
  await page.clock.fastForward(2000);
  await ready(page);
  expect(asked).toBe(2);
  late.resolve();
  await ended.promise;
  await page.waitForTimeout(500);
  expect(await page.locator("#save").innerText()).toBe("Saved");
  expect(await page.locator("#controls[inert]").count()).toBe(0);
}, 60_000);
