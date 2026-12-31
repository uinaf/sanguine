import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright";
import { afterAll, expect, onTestFinished } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, openRestricted, signedIn } from "./restricted-host.ts";

let built: Promise<string> | undefined;

export const profileName = "__Host-sanguine-profile";
export const marks = (page: Page) => page.locator("#paper [data-mark]");

export const status = (page: Page, text: string) =>
  expect.poll(() => page.locator("#save").innerText(), { timeout: 20_000 }).toBe(text);

export async function ready(page: Page) {
  await page.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await status(page, "Saved");
}

export async function draw(page: Page, y: number) {
  await page.mouse.move(450, y);
  await page.mouse.down();
  await page.mouse.move(630, y + 50, { steps: 8 });
  await page.mouse.up();
}

afterAll(async () => {
  if (built) {
    await rm(await built, { recursive: true, force: true });
  }
});

async function build() {
  const cwd = join(import.meta.dirname, "..");
  const folder = await mkdtemp(join(cwd, ".shared-"));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "restricted" },
  });

  return folder;
}

export async function openHome() {
  built ??= build();
  const host = await openRestricted(undefined, await built);
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  async function visit(email: string, width: number, exp?: number) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width, height: 844 },
      hasTouch: width === 390,
    });

    const signed = assertionFor(email, exp === undefined ? {} : { exp });
    await context.addCookies([signedIn(host.origin, signed)]);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    expect((await page.goto(host.origin))?.status()).toBe(200);

    return page;
  }

  return { host, browser, visit };
}
