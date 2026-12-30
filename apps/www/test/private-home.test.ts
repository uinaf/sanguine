import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

test("the built private homepage moves selected strokes together, and one undo takes that back", async () => {
  const cwd = join(import.meta.dirname, "..");
  const folder = await mkdtemp(join(cwd, ".private-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "" },
  });

  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 844 },
    serviceWorkers: "block",
  });

  await context.route("https://sanguine.build/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    await route.fulfill({ path: join(folder, pathname === "/" ? "index.html" : pathname) });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  const saved = () => page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();

  const ready = () => page.locator("#controls:not([inert]) #tools").waitFor();

  const places = () =>
    page
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

  async function drag(from: [number, number], to: [number, number]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  }

  await page.goto("https://sanguine.build/");
  await ready();
  await page.locator('[data-tool="pen"]').click();
  await drag([400, 300], [500, 300]);
  await drag([400, 360], [500, 360]);
  await saved();

  const before = await places();

  expect(before).toEqual(["translate(0 0)", "translate(0 0)"]);
  await page.locator('[data-tool="select"]').click();
  await drag([370, 270], [530, 390]);
  expect(await page.locator('[data-mark][aria-pressed="true"]').count()).toBe(2);
  await drag([450, 300], [490, 320]);

  const moved = await places();

  expect(moved[0]).not.toBe(before[0]);
  expect(moved[1]).toBe(moved[0]);
  await saved();
  await page.reload();
  await ready();
  expect(await places()).toEqual(moved);

  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(before);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(moved);

  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");
  await page.locator("[data-mark]").last().press("Shift+Enter");

  for (let i = 0; i < 20; i++) {
    await page.keyboard.down("ArrowRight");
  }

  const nudged = await places();

  expect(nudged).not.toEqual(moved);
  expect(nudged[1]).toBe(nudged[0]);
  await page.keyboard.up("ArrowRight");
  await saved();
  expect(await places()).toEqual(nudged);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(moved);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(nudged);
});
