import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { build } from "astro";
import { chromium, type Page } from "playwright";
import { expect, test } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { picture } from "./website-drawing.ts";

async function site(outDir: string) {
  const root = resolve(import.meta.dirname, "..");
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

  return { html, assets };
}

async function joinRoom(page: Page, url: string) {
  await page.goto(url);
  const label = page.locator('#save[data-writer^="Visitor-"]');
  await label.waitFor();

  return label.getAttribute("data-writer");
}

async function draw(writer: Page, reader: Page, count: number) {
  await writer.mouse.move(115, 233);
  await writer.mouse.down();
  await writer.mouse.move(199, 260, { steps: 10 });
  await reader.locator("[data-peer] polyline").waitFor();
  expect(await picture(reader)).toHaveLength(count - 1);
  await writer.mouse.up();
  await writer
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  await expect.poll(async () => (await picture(reader)).length).toBe(count);
  const marks = await picture(writer);
  expect(await picture(reader)).toEqual(marks);

  return marks;
}

test("two profiles see unfinished ink and keep both strokes and identities through restarts", async () => {
  await using cleanup = new AsyncDisposableStack();
  const dir = await mkdtemp(resolve(import.meta.dirname, "../../../.sanguine/shared-"));
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  const { html, assets } = await site(join(dir, "site"));
  const file = join(dir, "room.db");
  let server = await rehearsal(file, html, assets);
  cleanup.defer(() => server[Symbol.asyncDispose]());
  const errors: Array<string> = [];

  async function open(width: number) {
    const context = await chromium.launchPersistentContext(join(dir, String(width)), {
      viewport: { width, height: 844 },
    });

    cleanup.defer(() => context.close());
    context.on("weberror", (event) => errors.push(event.error().message));

    return context.newPage();
  }

  const left = await open(390);
  const right = await open(1280);
  const a = await joinRoom(left, server.url);
  const b = await joinRoom(right, server.url);
  expect(a).not.toBe(b);
  const [first] = await draw(left, right, 1);
  expect(first?.writer).toBe(a);
  const both = await draw(right, left, 2);
  expect(both).toContainEqual(first);
  expect(both.find((mark) => mark.id !== first?.id)?.writer).toBe(b);
  await left.context().close();
  await right.goto("about:blank");
  const port = server.port;
  await server[Symbol.asyncDispose]();
  server = await rehearsal(file, html, assets, port);
  const reopened = await open(390);
  expect(await joinRoom(reopened, server.url)).toBe(a);
  expect(await joinRoom(right, server.url)).toBe(b);

  for (const page of [reopened, right]) {
    await page
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor();
    expect(await picture(page)).toEqual(both);
  }

  expect(errors).toEqual([]);
});
