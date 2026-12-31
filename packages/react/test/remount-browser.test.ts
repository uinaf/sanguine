import { join } from "node:path";

import { Drawing } from "@sanguine.build/client/drawing";
import type { Page } from "playwright";
import { build } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { open } from "../../server/test/harness.ts";
import type { Editors } from "./page/remount.ts";

declare const editors: Editors;

const failed = "The drawing did not open. Load the page again.";

async function buildPage() {
  const built = await build({
    ...{ root: join(import.meta.dirname, "page"), configFile: false, logLevel: "warn" },
    define: { "process.env.NODE_ENV": '"development"' },
    build: {
      ...{ write: false, minify: false, target: "esnext" },
      rolldownOptions: {
        input: join(import.meta.dirname, "page/remount.ts"),
        output: { entryFileNames: "main.js" },
      },
    },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  return new Map(
    built.output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
}

const files = buildPage();

async function visit() {
  const built = await files;

  const { server } = await open({
    canvases: [Drawing],
    page: async () => ({
      middlewares: ({ url = "" }, response) => {
        const isHome = url === "/";
        const type = isHome ? "text/html" : url.endsWith(".wasm") ? "application/wasm" : "";

        const body = isHome
          ? '<!doctype html><body style="margin:0"><script type="module" src="/main.js"></script>'
          : built.get(url);

        response.writeHead(body === undefined ? 404 : 200, {
          "Content-Type": type || "text/javascript",
        });
        response.end(body);
      },
      close: async () => {},
    }),
  });

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const gate = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const sockets = new Set<unknown>();

  page.on("websocket", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await page.route(/\.wasm$/u, async (route) => {
    asked.resolve();
    await gate.promise;
    await route.continue();
  });
  await page.goto(server.url);
  await page.waitForFunction(() => "editors" in globalThis);

  return { page, sockets, isOpening: asked.promise, release: gate.resolve };
}

const show = (page: Page, name: string, keys: ReadonlyArray<string>, isStrict = false) =>
  page.evaluate((given) => editors.show(...given), [name, keys, isStrict] as const);

const leave = (page: Page, name: string) => page.evaluate((each) => editors.leave(each), name);

const statusOf = (page: Page, key: string) =>
  expect.poll(() => page.locator(`.${key} .sanguine-status`).textContent());

const marksOf = (page: Page, key: string) =>
  expect.poll(() => page.locator(`.${key} [data-mark]`).count());

const reported = (page: Page) => page.evaluate(() => editors.reported);

async function draw(page: Page, key: string): Promise<void> {
  await page.locator(`.${key}`).getByRole("button", { name: "Pen" }).click();

  const box = await page.locator(`.${key} .sanguine-paper`).boundingBox();
  const { x, y } = box ?? expect.fail("the editor has no paper");

  await page.mouse.move(x + 300, y + 120);
  await page.mouse.down();
  await page.mouse.move(x + 380, y + 160, { steps: 5 });
  await page.mouse.up();
}

test.each([
  { how: "a new key", isStrict: false, isKeyed: true },
  { how: "a new key in Strict Mode", isStrict: true, isKeyed: true },
  { how: "another root", isStrict: false, isKeyed: false },
  { how: "another root in Strict Mode", isStrict: true, isKeyed: false },
])("an editor that returns during an opening draws and saves: $how", async (given) => {
  const { isStrict, isKeyed } = given;
  const { page, sockets, isOpening, release } = await visit();
  const next = isKeyed ? "one" : "two";

  await show(page, "one", ["before"], isStrict);
  await isOpening;

  if (!isKeyed) {
    await leave(page, "one");
  }

  await show(page, next, ["after"], isStrict);
  await statusOf(page, "after").toBe("Opening the drawing");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  release();
  await statusOf(page, "after").toBe("Saved");

  await draw(page, "after");
  await marksOf(page, "after").toBe(1);
  await statusOf(page, "after").toBe("Saved");
  await expect.poll(() => sockets.size).toBe(1);

  await leave(page, next);
  await show(page, "last", ["again"], isStrict);
  await statusOf(page, "again").toBe("Saved");
  await marksOf(page, "again").toBe(1);
  expect(await reported(page)).toEqual([]);
});

test("two editors of one drawing at once are still refused in a browser", async () => {
  const { page, isOpening, release } = await visit();

  await show(page, "one", ["first"]);
  await isOpening;
  await show(page, "one", ["first", "second"]);
  await statusOf(page, "second").toBe(failed);
  release();
  await statusOf(page, "first").toBe("Saved");
  expect(await reported(page)).toEqual([
    "This page has the canvas drawing open already. Use that one, or close it first.",
  ]);
});
