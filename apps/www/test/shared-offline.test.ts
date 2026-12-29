import { join } from "node:path";
import { z } from "astro/zod";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { chromium } from "playwright";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { fillDevice } from "../../../lab/test/people.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test.each(["fails later", "throws at once"] as const)(
  "a full device keeps the earlier offline stroke when the next write %s",
  async (how) => {
    await using dir = await siteFolder();
    const { html, assets } = await site(join(dir.path, "shared"));
    const file = join(dir.path, "drawing.db");
    await using original = await rehearsal(file, html, assets);
    await using browser = await chromium.launch();
    await using context = await browser.newContext();
    context.setDefaultTimeout(8000);
    const tab = await context.newPage();
    const session = await context.newCDPSession(tab);
    const origin = new URL(original.url).origin;
    await session.send("Storage.overrideQuotaForOrigin", { origin, quotaSize: 1024 * 1024 });
    const author = await joinRoom(tab, original.url);
    await original[Symbol.asyncDispose]();
    await tab.getByText("Offline", { exact: true }).waitFor();

    const draw = async (y: number) => {
      await tab.mouse.move(115, y);
      await tab.mouse.down();
      await tab.mouse.move(199, y + 20, { steps: 10 });
      await tab.mouse.up();
    };

    await draw(230);
    await tab.locator('#save[title="Changes waiting on this device."]').waitFor();
    const [kept] = await picture(tab);
    expect(kept).toBeDefined();
    await tab.evaluate(fillDevice, { how, isLimited: true });
    await draw(310);
    await tab.getByRole("button", { name: "Check unsaved edits" }).click();
    const dialog = tab.getByRole("dialog", { name: "Unsaved edits" });
    await dialog
      .getByText("Only this page has the edit. Closing it loses the change.", { exact: true })
      .waitFor();
    expect(await dialog.getByText("Send this edit").count()).toBe(0);
    expect(await dialog.locator("svg").count()).toBe(1);
    expect(await picture(tab)).toEqual([kept]);
    await tab.evaluate(() => window.dispatchEvent(new Event("the device is free")));
    await session.send("Storage.overrideQuotaForOrigin", { origin });
    await tab.close();
    await using live = await rehearsal(file, html, assets, original.port);
    const next = await context.newPage();
    await next.goto(live.url);
    await next.getByRole("button", { name: "Check unsaved edits" }).click();
    await next.getByText("Add stroke · Never sent", { exact: true }).waitFor();
    await next.getByText(/^1 of 1 · /u).waitFor();
    next.once("dialog", (prompt) => prompt.accept());
    await next.getByText("Send this edit", { exact: true }).click();
    await next
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor();
    const peer = await browser.newPage();
    await joinRoom(peer, live.url);
    await expect.poll(() => picture(peer)).toMatchObject([{ writer: author, ink: kept?.ink }]);
  },
);

test("a reload through the shared service worker renews the visitor's idle deadline", async () => {
  vi.stubEnv("NODE_ENV", "production");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "shared"), "offline");
  let now = 1000;
  await using room = await rehearsal(join(dir.path, "room.db"), html, assets, 0, () => now);
  await using browser = await launchBrowser();
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const writer = await joinRoom(page, room.url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  now += 29 * 86_400_000;
  const reload = await page.reload();
  expect(reload?.fromServiceWorker()).toBe(true);
  const status = page.locator('#save[data-writer^="Visitor-"]');
  await status.waitFor();
  expect(await status.getAttribute("data-writer")).toBe(writer);
  now += 2 * 86_400_000;
  expect((await page.request.get(room.url)).status()).toBe(200);
  expect(await joinRoom(page, room.url)).toBe(writer);
});

test.each(["closed", "open"])(
  "an expired visitor's offline stroke stays on the device when a new profile joins (tab %s)",
  async (state) => {
    await using dir = await siteFolder();
    const { html, assets } = await site(join(dir.path, "shared"));
    const file = join(dir.path, "drawing.db");
    let now = 1000;
    await using original = await rehearsal(file, html, assets, 0, () => now);
    await using browser = await launchBrowser();
    await using context = await browser.newContext();
    context.setDefaultTimeout(8000);
    const tab = await context.newPage();
    const author = await joinRoom(tab, original.url);
    await original[Symbol.asyncDispose]();
    await tab.getByText("Offline", { exact: true }).waitFor();
    await tab.mouse.move(88, 220);
    await tab.mouse.down();
    await tab.mouse.move(123, 245);
    await tab.mouse.up();
    await tab.locator('#save[title="Changes waiting on this device."]').waitFor();
    expect(await picture(tab)).toHaveLength(1);

    const pending = async () => {
      const state = await context.storageState({ indexedDB: true });

      const store = z.object({ name: z.string(), records: z.array(z.unknown()) });
      const db = z.object({ name: z.string(), stores: z.array(store) });

      const origin = z
        .object({ indexedDB: z.array(db) })
        .parse(state.origins.find((item) => item.origin === new URL(original.url).origin));

      const database = origin.indexedDB.find((item) => item.name === "sanguine drawing");

      const rows = database?.stores.find((store) => store.name === "tabs")?.records ?? [];

      return rows.filter((row) => JSON.stringify(row).includes(String(author)));
    };

    const kept = await pending();
    expect(kept.length).toBeGreaterThan(0);

    if (state === "closed") {
      await tab.close();
    }

    now += 30 * 86_400_000;
    await using next = await rehearsal(file, html, assets, original.port, () => now);
    expect((await context.request.get(next.url)).status()).toBe(403);

    if (state === "open") {
      await tab.getByText("Access denied", { exact: true }).waitFor();
      await tab.getByText("Edits saved only on this device stay here.", { exact: true }).waitFor();
      expect(await tab.locator("#studio").isVisible()).toBe(false);
      await tab.close();
    }

    await context.clearCookies();
    const fresh = await context.newPage();
    expect(await joinRoom(fresh, next.url)).not.toBe(author);
    await fresh.getByText("Connected", { exact: true }).waitFor();
    expect(await fresh.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);
    expect(await picture(fresh)).toEqual([]);
    expect(await pending()).toEqual(kept);
    const peer = await browser.newPage();
    await joinRoom(peer, next.url);
    expect(await picture(peer)).toEqual([]);
  },
);

test("a lost save reply is resolved by the original edit ID after a tab closes", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "shared"));
  const file = join(dir.path, "drawing.db");
  await using server = await rehearsal(file, html, assets);
  await using browser = await launchBrowser();
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const payloads: Array<Buffer> = [];
  let drop = false;
  const dropped: Array<number> = [];
  await context.routeWebSocket("**/sanguine/canvas/drawing", (socket) => {
    const room = socket.connectToServer();
    socket.onMessage((bytes) => {
      if (Buffer.isBuffer(bytes)) {
        const message = decodeClientMessage(bytes);

        if (!message.ok) {
          expect.fail("Unreadable client message");
        }

        const { kind } = message.value;

        if (kind.case === "edit") {
          payloads.push(bytes);
        }
      }

      room.send(bytes);
    });
    room.onMessage((bytes) => {
      if (drop) {
        if (Buffer.isBuffer(bytes)) {
          const message = decodeServerMessage(bytes);

          if (message.ok && message.value.kind.case === "answer") {
            const { outcome } = message.value.kind.value;

            if (outcome.case === "saved") {
              dropped.push(outcome.value.position);
            }
          }
        }
      } else {
        socket.send(bytes);
      }
    });
  });
  const first = await context.newPage();
  const author = await joinRoom(first, server.url);
  const peer = await browser.newPage();
  await joinRoom(peer, server.url);
  drop = true;
  await first.mouse.move(88, 220);
  await first.mouse.down();
  await first.mouse.move(123, 245);
  await first.mouse.up();
  await expect.poll(() => picture(peer)).toMatchObject([{ writer: author }]);
  await expect.poll(() => dropped, { timeout: 3000 }).toEqual([1]);
  expect(payloads).toHaveLength(1);
  expect(await first.locator("#save").textContent()).not.toBe("Saved");
  await first.close();
  drop = false;
  const next = await context.newPage();
  expect(await joinRoom(next, server.url)).toBe(author);
  await next.getByText("Saved", { exact: true }).waitFor();
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toEqual(payloads[0]);
  expect(await picture(next)).toEqual(await picture(peer));
  expect(await picture(peer)).toHaveLength(1);
  expect(await next.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);

  for (const [page, y, count] of [
    [peer, 280, 2],
    [next, 330, 3],
  ] as const) {
    await page.mouse.move(100, y);
    await page.mouse.down();
    await page.mouse.move(180, y + 15);
    await page.mouse.up();
    await page.getByText("Saved", { exact: true }).waitFor();
    await page.locator('[data-mark^="local:"]').waitFor({ state: "detached" });
    await expect.poll(async () => (await picture(peer)).length, { timeout: 5000 }).toBe(count);
    await expect.poll(() => picture(next), { timeout: 5000 }).toEqual(await picture(peer));
  }
});

test.each([
  "tab close",
  "renderer crash and browser restart",
  "a crash during the next write",
] as const)(
  "offline reopening after %s keeps a shared stroke for its author to review exactly once",
  async (ending) => {
    vi.stubEnv("NODE_ENV", "production");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    await using dir = await siteFolder();
    const { html, assets } = await site(join(dir.path, "shared"), "offline");
    expect(html).not.toMatch(/Private · This device|stay private|stays in this browser/u);
    expect(html).toContain("Shared rehearsal");
    const file = join(dir.path, "drawing.db");
    await using browser = await launchBrowser();
    const viewport = { width: 390, height: 844 };
    const restart = ending !== "tab close";

    const launch = async () => {
      const pages = restart
        ? await chromium.launchPersistentContext(join(dir.path, "profile"), { viewport })
        : await browser.newContext({ viewport });

      pages.setDefaultTimeout(8000);

      return pages;
    };

    await using contexts = new AsyncDisposableStack();
    const context = contexts.use(await launch());
    await using original = await rehearsal(file, html, assets);
    const first = await context.newPage();
    const author = await joinRoom(first, original.url);
    await expect
      .poll(() =>
        first.evaluate(
          async () => (await navigator.serviceWorker.getRegistration())?.active?.state,
        ),
      )
      .toBe("activated");
    await original[Symbol.asyncDispose]();
    await first.getByText("Offline", { exact: true }).waitFor();
    await first.mouse.move(88, 220);
    await first.mouse.down();
    await first.mouse.move(123, 245);
    await first.mouse.up();
    await first.locator('#save[title="Changes waiting on this device."]').waitFor();
    const [stroke] = await picture(first);
    expect(stroke).toBeDefined();

    if (restart) {
      const session = await context.newCDPSession(first);

      if (ending === "a crash during the next write") {
        await first.evaluate(() => {
          const { put } = IDBObjectStore.prototype;
          IDBObjectStore.prototype.put = function (
            this: IDBObjectStore,
            ...args: Parameters<IDBObjectStore["put"]>
          ) {
            const request = put.apply(this, args);

            if (this.name === "tabs") {
              request.addEventListener("success", () => {
                const end = performance.now() + 8000;

                const hold = () => {
                  if (performance.now() >= end) {
                    this.transaction.abort();

                    return;
                  }

                  this.count().addEventListener("success", hold);
                };

                hold();
                document.body.dataset["writing"] = "yes";
                this.transaction.addEventListener("complete", () => {
                  document.body.dataset["writing"] = "done";
                });
              });
            }

            return request;
          };
        });
        await first.mouse.move(85, 310);
        await first.mouse.down();
        await first.mouse.move(140, 330);
        await first.mouse.up();
        await first.locator('body[data-writing="yes"]').waitFor();
        expect(await first.locator("#save").getAttribute("title")).toBe("Saving…");
      }

      const crashed = first.waitForEvent("crash");
      void session.send("Page.crash").catch(() => {});
      await crashed;
      await context.close();
    } else {
      await first.close();
    }

    const reopened = restart ? contexts.use(await launch()) : context;
    const page = await reopened.newPage();
    expect((await page.goto(original.url))?.fromServiceWorker()).toBe(true);
    await page.getByText("Offline", { exact: true }).waitFor();
    expect(await page.locator("#controls[inert]").count()).toBe(1);

    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();

      return (await Promise.all(keys.map(async (key) => (await caches.open(key)).keys())))
        .flat()
        .map((request) => new URL(request.url).pathname);
    });

    expect(cached).toContain("/offline-shell.html");
    expect(cached.some((path) => path.endsWith(".wasm"))).toBe(true);
    expect(
      cached.filter((path) => !path.startsWith("/_astro/") && !path.startsWith("/fonts/")),
    ).toEqual(["/offline-shell.html"]);
    await using live = await rehearsal(file, html, assets, original.port);
    const observer = await browser.newPage();
    await joinRoom(observer, live.url);
    await page.getByRole("button", { name: "Check unsaved edits" }).click();
    await page.getByRole("heading", { name: "Add stroke · Never sent" }).waitFor();
    const send = page.getByRole("button", { name: "Send this edit" });
    await send.waitFor();
    expect(await picture(observer)).toEqual([]);
    page.once("dialog", (dialog) => dialog.accept());
    await send.click();
    await expect
      .poll(() => picture(observer))
      .toMatchObject([{ writer: author, ink: stroke?.ink }]);
    await page.reload();
    await page.getByText("Saved", { exact: true }).waitFor();
    expect(await picture(page)).toEqual(await picture(observer));
    expect(await page.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);
  },
);
