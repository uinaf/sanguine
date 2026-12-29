import { join } from "node:path";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { chromium } from "playwright";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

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
});

test.each(["tab close", "renderer crash and browser restart"] as const)(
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
