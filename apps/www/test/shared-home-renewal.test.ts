import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { draw, marks, openHome, profileName, ready, status } from "./home-host.ts";
import { assertionFor, signedIn } from "./restricted-host.ts";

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

test("a page stays connected while its old pass still counts", async () => {
  const { host, visit } = await openHome();
  const phone = await visit("ben@example.org", 900);
  await ready(phone);
  const exp = Math.floor(Date.now() / 1000) + 30;
  const desktop = await visit("ann@example.org", 1280, exp);
  await ready(desktop);
  await desktop.evaluate(holdCalls);
  const { count, asked, head, body } = callsOn(desktop);
  const trail = phone.locator("#peers polyline:not([points=''])");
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
