import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright";
import { afterAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, openRestricted, signedIn } from "./restricted-host.ts";
import { editTogether, sharedHome } from "./shared-home.ts";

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

test("a page stays connected while its old pass still counts", async () => {
  const { host, visit } = await openHome();
  const phone = await visit("ben@example.org", 900);
  await ready(phone);
  const exp = Math.floor(Date.now() / 1000) + 30;
  const desktop = await visit("ann@example.org", 1280, exp);
  await ready(desktop);
  await desktop.evaluate(holdCalls);
  const { count, asked, head, body } = callsOn(desktop);
  const trail = phone.locator("#paper polyline:not([points=''])");
  await expect.poll(count, { timeout: 20_000 }).toBe(1);
  await desktop.mouse.move(450, 560);
  await desktop.mouse.down();
  await desktop.mouse.move(556, 603, { steps: 7 });
  await trail.waitFor({ state: "attached" });
  expect(await marks(phone).count()).toBe(0);
  await head(0, 401);
  await body(0);
  await status(desktop, "Reload to sign in");
  await draw(phone, 480);
  await marks(desktop).waitFor({ timeout: 5000 });
  const first = await marks(desktop).getAttribute("data-mark");
  await desktop.mouse.move(642, 556, { steps: 7 });
  await desktop.mouse.up();
  await marks(desktop).nth(1).waitFor();
  const stroke = desktop.locator(`#paper [data-mark]:not([data-mark="${first}"])`);
  const id = await stroke.getAttribute("data-mark");
  const path = stroke.locator("[data-ink]");
  expect((await path.boundingBox())?.width, "the part after the 401").toBeGreaterThan(180);
  expect(Date.now(), "the old pass still counts").toBeLessThan(exp * 1000);

  await desktop.context().addCookies([signedIn(host.origin, assertionFor("ann@example.org"))]);
  await asked(2);
  await head(1, 200);
  await body(1);
  await ready(desktop);
  await marks(phone).nth(1).waitFor();
  await trail.waitFor({ state: "detached" });
  expect(await phone.locator(`[data-mark="${id}"] [data-ink]`).getAttribute("d")).toBe(
    await path.getAttribute("d"),
  );

  await desktop.mouse.move(450, 640);
  await desktop.mouse.down();
  await desktop.mouse.move(630, 690, { steps: 8 });
  await trail.waitFor({ state: "attached" });
  expect(await marks(phone).count()).toBe(2);
  await desktop.mouse.up();
  await marks(phone).nth(2).waitFor();
  await trail.waitFor({ state: "detached" });
  await ready(desktop);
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

type Call = { readonly head: (status: number) => Promise<void>; readonly body: () => void };

declare const passCalls: Array<Call>;

function holdCalls() {
  const real = globalThis.fetch;
  const calls: Array<Call> = [];

  const fetch: typeof real = async (input, init) => {
    if (input !== "/profile/pass") {
      return real(input, init);
    }

    const head = Promise.withResolvers<number>();
    const body = Promise.withResolvers<void>();
    const read = Promise.withResolvers<void>();
    calls.push({
      head: (code) => {
        head.resolve(code);

        return read.promise;
      },
      body: body.resolve,
    });
    const status = await head.promise;
    let text = "";

    try {
      if (status === 200) {
        const answer = await real(input, init);

        if (!answer.ok) {
          throw new Error(`Expected a pass, got ${answer.status}`);
        }

        text = await answer.text();
      }

      read.resolve();
    } catch (error) {
      read.reject(error);
      throw error;
    }

    return new Response(
      new ReadableStream({
        async start(controller) {
          await body.promise;
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      }),
      { status },
    );
  };

  Object.assign(globalThis, { fetch, passCalls: calls });
}

function callsOn(page: Page) {
  const count = () => page.evaluate(() => passCalls.length);
  const asked = (wanted: number) => expect.poll(count, { timeout: 15_000 }).toBe(wanted);

  const head = (call: number, code: number) =>
    page.evaluate(([at = 0, given = 0]) => passCalls[at]?.head(given), [call, code]);

  const body = (call: number) => page.evaluate((at) => passCalls[at]?.body(), call);

  return { count, asked, head, body };
}

test("a pass still opens the page after the timeout and before the retry", async () => {
  const { visit } = await openHome();
  const page = await visit("ann@example.org", 1280);
  await ready(page);
  await page.addInitScript(holdCalls);
  const now = Date.now();
  await page.clock.install({ time: new Date(now - 10_000) });
  await page.clock.pauseAt(new Date(now));
  await page.reload();
  const { count, asked, head, body } = callsOn(page);
  await asked(1);
  await head(0, 200);
  await page.clock.fastForward(30_050);
  await status(page, "Offline");
  expect(await count()).toBe(1);
  await body(0);
  await ready(page);
  await page.clock.fastForward(2000);
  expect(await count()).toBe(1);
  await ready(page);
}, 45_000);

async function openWithTwoCalls(stroke = false) {
  const home = await openHome();
  const page = await home.visit("ann@example.org", 1280);
  await ready(page);
  await page.addInitScript(holdCalls);
  await page.clock.install();
  await page.reload();
  const { count, asked, head, body } = callsOn(page);

  await asked(1);
  await head(0, 200);
  await body(0);
  await ready(page);
  await home.host.kill();
  await status(page, "Offline");

  if (stroke) {
    await draw(page, 480);
    await status(page, "Offline · On device");
  }

  await home.host.start();
  await asked(2);
  await page.clock.fastForward(31_000);
  await page.clock.fastForward(2000);
  await asked(3);

  return { ...home, page, count, asked, head, body };
}

const [older, newer] = [1, 2];

test.each([
  { name: "a late 403 after a 401", first: [newer, 401], late: [older, 403], ends: "asks" },
  { name: "a late pass after a 401", first: [newer, 401], late: [older, 200], ends: "asks" },
  { name: "a 401 after a 403", first: [older, 403], late: [newer, 401], ends: "denied" },
  { name: "a late 401 after a pass", first: [newer, 200], late: [older, 401], ends: "saved" },
  { name: "a 401 after a slow pass", first: [older, 200], late: [newer, 401], ends: "asks" },
  { name: "a 403 after a slow pass", first: [older, 200], late: [newer, 403], ends: "denied" },
  {
    name: "a fresh pass after a slow pass",
    first: [older, 200],
    late: [newer, 200],
    ends: "saved",
  },
] as const)(
  "$name: $ends",
  async ({ first, late, ends }) => {
    const { page, count, asked, head, body } = await openWithTwoCalls();

    const text = {
      asks: "Reload to sign in",
      denied: "Access denied · Reload to sign in",
      saved: "Saved",
    }[ends];

    if (late[1] === 200) {
      await head(late[0], late[1]);
    }

    await head(first[0], first[1]);
    await body(first[0]);
    const waitingForRetry = first[0] === older && first[1] === 200;
    await status(page, waitingForRetry ? "Offline" : text);
    await head(late[0], late[1]);
    await body(late[0]);

    if (waitingForRetry) {
      await status(page, text);
    }

    await page.clock.fastForward(500);
    expect(await page.locator("#save").innerText()).toBe(text);
    expect(await page.locator("#controls[inert]").count()).toBe(ends === "saved" ? 0 : 1);

    if (ends === "asks") {
      await asked(4);
      await head(3, 200);
      await body(3);
      await ready(page);
    } else {
      await page.clock.fastForward(10_000);
      expect(await count(), "it asks no more").toBe(3);
    }
  },
  60_000,
);

test("a slow renewal cannot keep a socket open after a change of writer", async () => {
  const { host, visit } = await openHome();
  const exp = Math.floor(Date.now() / 1000) + 24;
  const page = await visit("ann@example.org", 1280, exp);
  await ready(page);
  await page.clock.install();
  const connections: Array<{ closed: boolean }> = [];
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname === "/sanguine/canvas/drawing") {
      const connection = { closed: false };
      connections.push(connection);
      socket.on("close", () => {
        connection.closed = true;
      });
    }
  });
  await page.reload();
  await ready(page);
  await page.evaluate(holdCalls);
  const { count, asked, head, body } = callsOn(page);
  const context = page.context();
  await context.addCookies([signedIn(host.origin, assertionFor("ann@example.org"))]);
  await asked(1);
  await head(0, 200);
  await context.clearCookies({ name: profileName });
  const other = await context.newPage();
  await other.goto(host.origin);
  await ready(other);
  await page.clock.fastForward(31_000);
  await page.clock.fastForward(2000);
  await asked(2);
  await head(1, 200);
  expect(connections).toEqual([{ closed: false }]);
  await body(0);
  await body(1);
  await expect
    .poll(() => page.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Reload to sign in");
  await expect.poll(() => connections).toEqual([{ closed: true }]);
  expect(Date.now(), "the original pass would still count").toBeLessThan(exp * 1000);
  expect(await page.locator("#controls[inert]").count()).toBe(1);
  expect(await count()).toBe(2);
}, 60_000);

test.each(["first", "last"])(
  "a page stops after a writer change when the old pass arrives %s",
  async (order) => {
    const { host, page, count, asked, head, body } = await openWithTwoCalls(true);
    const context = page.context();
    const own = (await context.cookies(host.origin)).filter(({ name }) => name === profileName);
    await head(older, 200);
    await context.clearCookies({ name: profileName });
    const other = await context.newPage();
    await other.goto(host.origin);
    await ready(other);

    const connections: Array<string> = [];
    page.on("websocket", (socket) => {
      const { pathname } = new URL(socket.url());

      if (pathname === "/sanguine/canvas/drawing") {
        connections.push(pathname);
      }
    });

    await head(newer, 200);

    if (order === "first") {
      await body(older);
    }

    await body(newer);
    await expect
      .poll(() => page.locator("#save").innerText(), { timeout: 5000 })
      .toBe("Reload to sign in");

    if (order === "last") {
      await body(older);
    }

    await page.clock.fastForward(10_000);
    expect(connections, "neither pass can reopen this drawing").toEqual([]);
    expect(await page.locator("#save").innerText()).toBe("Reload to sign in");
    expect(await page.locator("#controls[inert]").count()).toBe(1);
    expect(await marks(page).count(), "the work stays in sight").toBe(1);
    expect(await marks(other).count()).toBe(0);
    expect(await count(), "it asks no more").toBe(3);

    await context.addCookies(own);
    await page.reload();
    await asked(1);
    await head(0, 200);
    await body(0);
    const send = page.getByRole("button", { name: "Send now" });
    await send.waitFor();
    expect(await marks(other).count(), "nothing goes out by itself").toBe(0);
    await send.click();
    await ready(page);
    await marks(other).waitFor();
    expect(await marks(other).count(), "its own writer saves it").toBe(1);
  },
  60_000,
);
