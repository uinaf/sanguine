import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "vite";
import { expect, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import type { Mark } from "../src/editor.ts";

declare const heard: Array<ReadonlyArray<Mark>>;

test("one Undo in the editor takes back the move or the erase of all selected marks", async () => {
  await using cleanup = new AsyncDisposableStack();
  const outDir = await mkdtemp(join(tmpdir(), "editor-"));
  cleanup.defer(() => rm(outDir, { recursive: true, force: true }));

  await build({
    root: import.meta.dirname,
    configFile: false,
    logLevel: "error",
    build: {
      outDir,
      rolldownOptions: {
        input: join(import.meta.dirname, "editor-page.ts"),
        external: ["@sanguine.build/client/browser"],
        output: { entryFileNames: "editor.js" },
      },
    },
  });

  const script = await readFile(join(outDir, "editor.js"), "utf8");
  const browser = cleanup.use(await launchBrowser());
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });

  await page.route("https://sanguine.build/**", (route) =>
    route.fulfill(
      new URL(route.request().url()).pathname === "/editor.js"
        ? { contentType: "text/javascript", body: script }
        : {
            contentType: "text/html",
            body: '<!doctype html><body><script type="module" src="/editor.js"></script>',
          },
    ),
  );
  await page.goto("https://sanguine.build/");

  const shown = () =>
    page
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

  const undo = page.getByRole("button", { name: "Undo" });
  const before = ["translate(0 -50)", "translate(0 50)"];

  await expect.poll(shown).toEqual(before);
  await page.mouse.move(350, 200);
  await page.mouse.down();
  await page.mouse.move(650, 400);
  await page.mouse.up();
  await page.mouse.move(500, 250);
  await page.mouse.down();
  await page.mouse.move(530, 260);
  await page.mouse.up();
  await expect.poll(shown).toEqual(["translate(30 -40)", "translate(30 60)"]);
  await undo.click();
  await expect.poll(shown).toEqual(before);
  expect(await undo.isDisabled()).toBe(true);

  await page.locator('[data-mark="b"]').focus();
  await page.keyboard.press("Delete");
  await expect.poll(shown).toEqual([]);
  await undo.click();
  await expect.poll(shown).toEqual(before);
  expect(await page.evaluate(() => heard.map((marks) => marks.length))).toEqual([2, 2, 0, 2]);
});
