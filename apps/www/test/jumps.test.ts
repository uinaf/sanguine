import { mkdtempDisposable, readFile, readdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { build } from "astro";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { picture } from "./website-drawing.ts";

const key = "sanguine:my-drawings";

async function site(dir: string) {
  const root = resolve(import.meta.dirname, "..");
  const outDir = join(dir, "site");
  const entry = resolve(root, "../../lab/multi/page.ts");
  await build({
    root,
    outDir,
    logLevel: "error",
    vite: { resolve: { alias: [{ find: "../canvas.ts", replacement: entry }] } },
  });
  const html = await readFile(join(outDir, "index.html"), "utf8");
  const assets = new Map<string, { contentType: string; body: Uint8Array }>();

  const types = new Map([
    [".css", "text/css"],
    [".js", "text/javascript"],
    [".png", "image/png"],
    [".woff2", "font/woff2"],
    [".wasm", "application/wasm"],
  ]);

  for (const folder of ["_astro", "fonts"]) {
    for (const name of await readdir(join(outDir, folder))) {
      const contentType = types.get(extname(name));

      if (contentType) {
        assets.set(`/${folder}/${name}`, {
          contentType,
          body: await readFile(join(outDir, folder, name)),
        });
      }
    }
  }

  return rehearsal(join(dir, "room.db"), html, assets);
}

const action = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

const saved = (page: Page) =>
  page
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();

const locations = (page: Page) => page.evaluate((name) => localStorage.getItem(name), key);

async function drag(page: Page, x: number, y: number, end: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(end, y, { steps: 5 });
  await page.mouse.up();
}

async function menu(page: Page) {
  await action(page, "Canvas menu");
  await action(page, "My drawings");
}

async function share(page: Page, expected: string) {
  await page.evaluate(() => {
    history.replaceState(null, "", "/?source=local#drawing");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value: string) {
          document.body.dataset["copied"] = value;
        },
      },
    });
  });
  await action(page, "Canvas menu");
  await action(page, "Share");
  await page.getByText("Link copied", { exact: true }).waitFor();
  expect(await page.locator("body").getAttribute("data-copied")).toBe(expected);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("Clipboard blocked")) },
    });
  });
  await action(page, "Share");
  const link = page.getByRole("textbox", { name: "Canvas link" });
  await link.waitFor();
  expect(await link.inputValue()).toBe(expected);
  expect(await link.evaluate((field) => field === document.activeElement)).toBe(true);
  await page.keyboard.press("Escape");
  await page.evaluate(() => history.replaceState(null, "", "/"));
}

async function center(page: Page) {
  return page.locator("#paper [data-ink]").evaluate((path) => {
    const { left, top, width, height } = path.getBoundingClientRect();

    return { x: left + width / 2, y: top + height / 2, width };
  });
}

test("share the root and return to a confirmed drawing after another visitor moves it", async () => {
  await using folder = await mkdtempDisposable(
    resolve(import.meta.dirname, "../../../.sanguine/jumps-"),
  );

  await using app = await site(folder.path);
  await using browser = await launchBrowser();
  const errors: Array<string> = [];

  async function profile() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (error) => errors.push(error.message));

    return page;
  }

  const page = await profile();
  const held: Array<() => void> = [];
  let delaying = false;
  await page.routeWebSocket("**/sanguine/canvas/drawing", (socket) => {
    const room = socket.connectToServer();
    room.onMessage((message) => {
      if (delaying) {
        held.push(() => socket.send(message));
      } else {
        socket.send(message);
      }
    });
  });
  await page.goto(app.url);
  await page.getByText("Connected", { exact: true }).waitFor();
  await share(page, app.url);
  delaying = true;
  await drag(page, 200, 240, 300);
  await expect.poll(() => held.length).toBeGreaterThan(0);
  expect(await picture(page)).toHaveLength(1);
  expect(await locations(page)).toBeNull();
  delaying = false;

  for (const send of held) {
    send();
  }

  await saved(page);
  const mark = (await picture(page))[0] ?? expect.fail("Missing confirmed stroke");
  const jump = { id: mark.id, writer: mark.writer, position: 1 };
  expect(JSON.parse((await locations(page)) ?? "null")).toEqual([jump]);
  await page.reload();
  await saved(page);
  const peer = await profile();
  await peer.goto(app.url);
  await saved(peer);
  await menu(peer);
  await peer.getByText("No saved drawings in this browser.").waitFor();
  await peer.keyboard.press("Escape");
  await action(peer, "Select");
  await drag(peer, 250, 240, 500);
  await saved(peer);
  await expect.poll(async () => (await center(page)).x).toBeCloseTo(500, 0);
  expect(await locations(peer)).toBeNull();
  await action(page, "Canvas menu");
  await action(page, "Zoom in");
  await page.keyboard.press("Escape");
  const zoomed = await center(page);
  await action(page, "Hand");
  await drag(page, 320, 410, 940);
  expect((await center(page)).x).toBeGreaterThan(zoomed.x + 600);
  await menu(page);
  await action(page, "Drawing at #1");
  const result = await center(page);
  expect(result.x).toBeCloseTo(640, 0);
  expect(result.y).toBeCloseTo(400, 0);
  expect(result.width).toBeCloseTo(zoomed.width, 1);
  expect(page.url()).toBe(app.url);
  await action(page, "Eraser");
  await page.mouse.click(640, 400);
  await saved(page);
  expect(await picture(page)).toEqual([]);
  await menu(page);
  expect(await page.getByRole("button", { name: "Drawing at #1 unavailable" }).isDisabled()).toBe(
    true,
  );
  await page.evaluate(
    ({ name, record }) => {
      localStorage.setItem(name, JSON.stringify([{ ...record, id: "0".repeat(32) }]));
    },
    { name: key, record: jump },
  );
  await page.reload();
  await saved(page);
  await menu(page);
  expect(await page.getByRole("button", { name: "Drawing at #1 unavailable" }).isDisabled()).toBe(
    true,
  );
  const blocked = await profile();
  await blocked.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage unavailable", "SecurityError");
      },
    });
  });
  await blocked.goto(app.url);
  await saved(blocked);
  await drag(blocked, 200, 240, 300);
  await saved(blocked);
  await menu(blocked);
  await blocked.getByText(/Storage unavailable/u).waitFor();
  await action(blocked, "Drawing at #4");
  expect((await center(blocked)).x).toBeCloseTo(640, 0);
  expect(errors).toEqual([]);
});
