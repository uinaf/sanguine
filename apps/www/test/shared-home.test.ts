import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { draw, marks, openHome, profileName, ready, status } from "./home-host.ts";
import { assertionFor, signedIn } from "./restricted-host.ts";
import { editTogether, sharedHome } from "./shared-home.ts";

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

  await editTogether(await visit("ann@example.org", 1280), phone, host);

  const profileCookie =
    (await profile.cookies(host.origin)).find(
      (cookie) => cookie.name === "__Host-sanguine-profile",
    ) ?? expect.fail("missing profile");

  await back.route("**/profile/pass", async (route) => {
    const signed = assertionFor("ben@example.org");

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
  const ann = await visit("ann@example.org", 1280);
  const ben = await visit("ben@example.org", 1280);
  const watching = await visit("ann@example.org", 1280);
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

async function interceptPass(page: Page) {
  let answer: number | undefined;
  let asked = 0;

  await page.route("**/profile/pass", async (route) => {
    asked += 1;
    await (answer === undefined
      ? route.continue()
      : route.fulfill({ status: answer, body: "<!doctype html>" }));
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
  pass.answer(200);
  await expect.poll(pass.asked, { timeout: 20_000 }).toBeGreaterThan(0);
  await status(desktop, "Reload to sign in");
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

test("a sign-in that ends on the way to the Worker lets a new one save the waiting stroke", async () => {
  const { host, visit } = await openHome();
  const desktop = await visit("ann@example.org", 1280);
  const phone = await visit("ben@example.org", 900);
  await ready(desktop);
  await ready(phone);
  await host.kill();
  await status(desktop, "Offline");
  await draw(desktop, 480);
  await status(desktop, "Offline · On device");
  const id = await marks(desktop).getAttribute("data-mark");

  const exp = Math.floor(Date.now() / 1000) + 8;
  const context = desktop.context();
  await context.addCookies([signedIn(host.origin, assertionFor("ann@example.org", { exp }))]);
  const left: Array<number> = [];
  const answers: Array<number> = [];
  desktop.on("response", (answer) => {
    if (answer.url().endsWith("/profile/pass")) {
      answers.push(answer.status());
    }
  });
  await desktop.route("**/profile/pass", async (route) => {
    left.push(Date.now());
    await desktop.waitForTimeout(Math.max(0, exp * 1000 + 50 - Date.now()));
    await route.continue();
  });
  await host.start();
  await status(desktop, "Reload to sign in");
  expect(left[0], "it left with a good sign-in").toBeLessThan(exp * 1000);
  expect(new Set(answers)).toEqual(new Set([401]));
  await ready(phone);
  expect(await marks(phone).count()).toBe(0);

  await context.addCookies([signedIn(host.origin, assertionFor("ann@example.org"))]);
  await ready(desktop);
  await marks(phone).waitFor();
  expect(answers.at(-1)).toBe(200);

  for (const page of [desktop, phone]) {
    await page.reload();
    await ready(page);
    expect(await marks(page).count()).toBe(1);
    expect(await marks(page).getAttribute("data-mark")).toBe(id);
  }
}, 60_000);
