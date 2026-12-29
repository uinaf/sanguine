import { mkdtempDisposable } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test("both visitors watch an artist, only its owner can stop and undo it", async () => {
  await using dir = await mkdtempDisposable(
    resolve(import.meta.dirname, "../../../.sanguine/artists-"),
  );

  const { html, assets } = await site(join(dir.path, "shared"));
  await using server = await rehearsal(join(dir.path, "room.db"), html, assets);
  await using browser = await launchBrowser();
  const owner = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const reader = await browser.newPage();
  const errors: Array<string> = [];

  for (const page of [owner, reader]) {
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => errors.push(error.message));
    await joinRoom(page, server.url);
  }

  await owner.locator("#menu").click();
  await owner.getByRole("button", { name: "Summon artist" }).click();
  await owner.getByRole("button", { name: "Pip", exact: true }).click();
  await reader.locator("[data-mark]").nth(1).waitFor({ state: "attached" });
  await reader.locator("#menu").click();
  expect(await reader.getByRole("button", { name: /^Stop Pip/u }).count()).toBe(0);
  await owner.getByRole("button", { name: /^Stop Pip/u }).click();
  const undo = owner.getByRole("button", { name: /^Undo Pip/u });
  await undo.waitFor();
  const stopped = await picture(owner);
  expect(stopped.length).toBeGreaterThan(1);
  expect(stopped.length).toBeLessThan(35);
  await expect.poll(() => picture(reader)).toEqual(stopped);
  expect(await reader.getByRole("button", { name: /^Undo Pip/u }).count()).toBe(0);
  await reader.locator("#menu").click();
  await reader.mouse.move(150, 240);
  await reader.mouse.down();
  await reader.mouse.move(175, 290);
  await reader.mouse.up();
  await expect.poll(async () => (await picture(owner)).length).toBe(stopped.length + 1);
  const human = (await picture(reader)).filter((mark) => !stopped.some(({ id }) => id === mark.id));
  expect(human).toHaveLength(1);
  await undo.click();
  await expect.poll(() => picture(reader)).toEqual(human);
  await joinRoom(owner, server.url);
  await expect.poll(() => picture(owner)).toEqual(human);
  expect(errors).toEqual([]);
});
