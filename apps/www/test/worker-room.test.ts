import { resolve } from "node:path";
import { chromium } from "playwright";
import { expect, test } from "vite-plus/test";
import { startCloudflare, type PageFile } from "../../../packages/cloudflare/test/harness.ts";
import { freePort } from "../../../packages/server/test/harness.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test("workerd expires two idle drawing sockets and refuses the old profile after restart", async () => {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  await using dir = await siteFolder();
  const { html, assets } = await site(resolve(dir.path, "site"));
  const page = new Map<string, PageFile>();

  for (const [path, asset] of assets) {
    page.set(path, { type: asset.contentType, body: asset.body });
  }

  const room = await startCloudflare(
    port,
    resolve(import.meta.dirname, "../../../lab/multi/access/worker.ts"),
    { page, secrets: { HTML: Buffer.from(html).toString("base64"), SHORT_PROFILE: "yes" } },
  );

  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  const first = await profile.newPage();
  const other = await profile.newPage();
  const writer = await joinRoom(first, origin);
  expect(await joinRoom(other, origin)).toBe(writer);
  await Promise.all(
    [first, other].map((tab) =>
      tab.getByText("Offline", { exact: true }).waitFor({ timeout: 8000 }),
    ),
  );
  expect((await profile.request.get(origin)).status()).toBe(403);
  await room.kill();
  await room.start();
  expect((await profile.request.get(origin)).status()).toBe(403);
  expect((await fetch(origin)).status).toBe(200);
});

test("two profiles keep their writers and their strokes through a workerd restart", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(resolve(dir.path, "site"));
  const page = new Map<string, PageFile>();

  for (const [path, asset] of assets) {
    page.set(path, { type: asset.contentType, body: asset.body });
  }

  const port = await freePort();
  const url = `http://localhost:${port}/`;

  const room = await startCloudflare(
    port,
    resolve(import.meta.dirname, "../../../lab/multi/access/worker.ts"),
    { page, secrets: { HTML: Buffer.from(html).toString("base64") } },
  );

  for (const stale of ["invalid", "0".repeat(64)]) {
    const response = await fetch(url, { headers: { cookie: `sang665_${port}=${stale}` } });
    expect(response.status).toBe(403);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }

  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  const ann = await profile.newPage();
  const ben = await browser.newPage();

  for (const tab of [ann, ben]) {
    tab.setDefaultTimeout(8000);
  }

  const first = (await joinRoom(ann, url)) ?? expect.fail();
  expect(await profile.cookies(url)).toMatchObject([
    { name: `sang665_${port}`, httpOnly: true, sameSite: "Lax", path: "/" },
  ]);
  const second = (await joinRoom(ben, url)) ?? expect.fail();
  expect(first).not.toBe(second);
  const other = await ann.context().newPage();
  expect(await joinRoom(other, url)).toBe(first);
  await other.close();

  for (const [tab, y] of [
    [ann, 245],
    [ben, 305],
  ] as const) {
    await tab.mouse.move(120, y);
    await tab.mouse.down();
    await tab.mouse.move(195, y + 10);
    await tab.mouse.up();
    await tab.getByText("Saved", { exact: true }).waitFor();
  }

  await expect
    .poll(async () => (await picture(ben)).map((mark) => mark.writer).sort())
    .toEqual([first, second].sort());
  const saved = await picture(ben);
  await expect.poll(() => picture(ann)).toEqual(saved);
  await room.kill();
  await ann.getByText("Offline", { exact: true }).waitFor();
  await ben.getByText("Offline", { exact: true }).waitFor();
  await room.start();
  await ann.getByText("Saved", { exact: true }).waitFor();
  await ben.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(saved);
  expect(await picture(ben)).toEqual(saved);
  expect(await joinRoom(ann, url)).toBe(first);
  expect(await joinRoom(ben, url)).toBe(second);
  expect(await picture(ann)).toEqual(saved);
  expect(await picture(ben)).toEqual(saved);
  const fresh = await browser.newPage();
  expect([first, second]).not.toContain(await joinRoom(fresh, url));
  expect(await picture(fresh)).toEqual(saved);
});
