import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { expect, test } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { joinRoom, site } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test("a reader can go back while another visitor keeps drawing", async () => {
  await using cleanup = new AsyncDisposableStack();
  const dir = await mkdtemp(resolve(import.meta.dirname, "../../../.sanguine/replay-"));
  cleanup.defer(() => rm(dir, { recursive: true, force: true }));
  const { html, assets } = await site(join(dir, "site"));
  const server = cleanup.use(await rehearsal(join(dir, "room.db"), html, assets));
  const browser = await chromium.launch();
  cleanup.defer(() => browser.close());
  const reader = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const writer = await browser.newPage();
  const errors: Array<string> = [];

  for (const page of [reader, writer]) {
    page.on("pageerror", (error) => errors.push(error.message));
    await joinRoom(page, server.url);
  }

  async function draw(count: number) {
    await writer.mouse.move(150 + count * 28, 250);
    await writer.mouse.down();
    await writer.mouse.move(160 + count * 28, 280);
    await writer.mouse.up();
    await expect.poll(async () => (await picture(writer)).length).toBe(count);
    await writer
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor();

    return picture(writer);
  }

  const first = await draw(1);
  await draw(2);
  await expect.poll(async () => (await picture(reader)).length).toBe(2);
  expect(await reader.evaluate(async () => (await fetch("/replay/1")).status)).toBe(403);
  expect(
    await reader.evaluate(
      async () =>
        (
          await fetch("/replay/1", {
            headers: { "X-Canvas-History": "another-history" },
          })
        ).status,
    ),
  ).toBe(409);
  await reader.locator("#menu").click();
  await reader.getByRole("button", { name: "Replay", exact: true }).click();
  const slider = reader.getByRole("slider", { name: "Replay position" });
  await reader.getByText("Replay · 2", { exact: true }).waitFor();
  const beforeSeek = performance.now();
  await slider.press("ArrowLeft");
  await reader.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await picture(reader)).toEqual(first);
  const seekMs = performance.now() - beforeSeek;
  await reader.mouse.move(145, 400);
  await reader.mouse.down();
  await reader.mouse.move(185, 420);
  await reader.mouse.up();
  await reader.keyboard.press("Enter");
  const latest = await draw(3);
  expect(await picture(reader)).toEqual(first);
  await slider.press("Home");
  await reader.getByText("Replay · 0", { exact: true }).waitFor();
  expect(await picture(reader)).toEqual([]);
  const beforeLive = performance.now();
  await reader.getByRole("button", { name: "Return to live" }).click();
  await expect.poll(() => picture(reader)).toEqual(latest);
  process.stdout.write(
    `${JSON.stringify({ seekMs, returnToLiveMs: performance.now() - beforeLive })}\n`,
  );
  await reader.mouse.move(145, 400);
  await reader.mouse.down();
  await reader.mouse.move(185, 420);
  await reader.mouse.up();
  await expect.poll(async () => (await picture(writer)).length).toBe(4);
  expect(errors).toEqual([]);
});
