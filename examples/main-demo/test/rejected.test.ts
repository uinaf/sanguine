import { rm } from "node:fs/promises";
import { join } from "node:path";

import type { Locator } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { fillPage } from "../../../tools/fill-page.ts";
import { launchBrowser } from "../../../tools/launch.ts";

import { promiseOnSqlite } from "./places.ts";

const refusal =
  "This page has too many changes that are not saved yet. Wait until they are saved, or drop some of them. Then make this change again.";

const focused = (locator: Locator) =>
  locator.evaluate((element) => element === document.activeElement);

async function openDemo() {
  const place = await promiseOnSqlite.openPlace();
  const app = await place.open(promiseOnSqlite.sdk);

  onTestFinished(() => app[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(app.url);
  await page.getByRole("button", { name: "Add 40 cards" }).click();
  await expect.poll(() => page.locator("article").count()).toBe(40);
  await expect.poll(() => page.locator(".bar [role=status]").textContent()).toBe("Saved");

  return { app, context, page };
}

test("refused titles and weeks keep drafts, stay off cards, say why, and Escape/IME cancel", async () => {
  const { page } = await openDemo();
  const title = "Choose the date";
  const input = page.getByLabel(`Title of ${title}`, { exact: true });

  await input.fill("Throw this away");
  await input.press("Escape");
  await expect.poll(() => input.inputValue()).toBe(title);
  expect(await focused(input)).toBe(true);

  await input.fill("Composing");
  await input.evaluate((element) => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
  });
  expect(await input.inputValue()).toBe("Composing");
  await input.press("Escape");
  await expect.poll(() => input.inputValue()).toBe(title);

  await input.fill("Choose a new date");
  await input.press("Enter");

  const renamed = page.getByLabel("Title of Choose a new date", { exact: true });

  await expect.poll(() => renamed.inputValue()).toBe("Choose a new date");
  expect(await focused(page.locator("body"))).toBe(true);
  await renamed.fill("   ");
  await renamed.press("Enter");
  await expect.poll(() => renamed.inputValue()).toBe("Choose a new date");
  await expect.poll(() => page.locator(".bar [role=status]").textContent()).toBe("Saved");

  const filler = page.getByLabel("Title of Thank everybody", { exact: true });

  await filler.fill("x".repeat(600_000));
  await filler.press("Enter");
  await page.locator(".unsaved").first().waitFor();

  const week = page.getByLabel("Week of Ask the neighbours", { exact: true });

  await week.selectOption("20");
  await page.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await week.inputValue()).toBe("10");
  expect(await page.locator("article [role=alert]").count()).toBe(0);

  const draft = "  A title that cannot be saved  ";

  await renamed.fill(draft);
  await renamed.press("Enter");
  await expect.poll(() => renamed.inputValue()).toBe(draft);
  await expect.poll(() => page.getByRole("alert").filter({ hasText: refusal }).count()).toBe(1);
  expect(await page.locator("article [role=alert]").count()).toBe(0);
  await renamed.press("Escape");
  await expect.poll(() => renamed.inputValue()).toBe("Choose a new date");
  await expect.poll(() => page.getByRole("alert").filter({ hasText: refusal }).count()).toBe(0);
});

test("a refused add says why, stays off the cards, and keeps the heading focused", async () => {
  const { app, context, page } = await openDemo();

  await app.kill();
  await page.getByText("No connection").waitFor();
  await fillPage(page, "street-party");

  await page.close();
  await rm(join(app.folder, ".sanguine"), { recursive: true, force: true });
  await app.start();

  const fresh = await context.newPage();

  await fresh.goto(app.url);

  const unsaved = fresh.locator(".unsaved");

  await expect.poll(() => unsaved.count()).toBe(8);
  await expect
    .poll(() => unsaved.filter({ hasText: "Checking whether this edit was saved." }).count())
    .toBe(0);
  await fresh.getByRole("button", { name: "Add 40 cards" }).click();
  await fresh.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await fresh.locator("article").count()).toBe(0);
  expect(await focused(fresh.locator("h1"))).toBe(true);
});
