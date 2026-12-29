import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../tools/launch.ts";
import { buildPage, pageFile } from "../test/page-files.ts";
import { rehearsal } from "./server.ts";

test("a new tab sends a closed tab’s stroke only after confirming that one edit", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "recovery-"));
  const file = join(dir.path, "room.db");
  const files = await buildPage(import.meta.dirname, "recovery-fixture.ts");
  const html = String(pageFile(files, "/").body);

  const assets = new Map(
    Array.from(files.keys(), (path) => [path, pageFile(files, path)] as const),
  );

  await using browser = await launchBrowser();
  const context = await browser.newContext();
  const first = await context.newPage();
  await using original = await rehearsal(file, html, assets);
  await first.goto(original.url);
  await first.getByText("Connected", { exact: true }).waitFor();
  await original[Symbol.asyncDispose]();
  await first.getByText("Offline", { exact: true }).waitFor();
  await first.getByRole("button", { name: "Draw" }).click();
  await first.locator('#save[title="Changes waiting on this device."]').waitFor();
  await first.close();

  await using reopened = await rehearsal(file, html, assets, original.port);
  const page = await context.newPage();
  await page.goto(reopened.url);
  await page.getByRole("button", { name: "Check unsaved edits" }).click();
  await page.getByRole("heading", { name: "Add stroke · Never sent" }).waitFor();
  await page.getByText(/It can undo newer work/u).waitFor();
  const send = page.getByRole("button", { name: "Send this edit" });
  page.once("dialog", (prompt) => prompt.dismiss());
  await send.click();
  const observer = await browser.newPage();
  await observer.goto(reopened.url);
  await observer.getByText("Connected", { exact: true }).waitFor();
  page.once("dialog", (prompt) => prompt.accept());
  await send.click();
  await observer.getByText("Saved", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Close" }).click();
  await page.reload();
  await page.getByText("Saved", { exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);
});
