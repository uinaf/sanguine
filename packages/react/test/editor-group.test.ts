import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "vite";
import { expect, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import type { Mark } from "../src/editor.ts";

declare const heard: Array<ReadonlyArray<Mark>>;
declare const saved: Array<number>;

declare function showSession(session: number): void;
declare function closeEditor(): void;

async function openEditor(cleanup: AsyncDisposableStack) {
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

  return page;
}

test("one Undo in the editor takes back the move or the erase of all selected marks", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await openEditor(cleanup);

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

test("a held move cannot reach a different session or save after unmount", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await openEditor(cleanup);
  const top = page.locator('[data-mark="a"]');

  const hold = async () => {
    await page.mouse.move(350, 200);
    await page.mouse.down();
    await page.mouse.move(650, 400);
    await page.mouse.up();
    await page.keyboard.down("ArrowRight");
    expect(await top.getAttribute("transform")).toBe("translate(1 -50)");
  };

  await page.evaluate(() => showSession(1));
  await page.getByLabel("Room 1").waitFor();
  await hold();
  await page.evaluate(() => showSession(2));
  await page.getByLabel("Room 2").waitFor();
  await page.keyboard.up("ArrowRight");
  expect(await top.getAttribute("transform")).toBe("translate(0 -50)");
  expect(await page.evaluate(() => saved)).toEqual([]);

  await hold();
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => saved)).toEqual([2]);
  await hold();
  await page.evaluate(() => closeEditor());
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => saved)).toEqual([2]);
});
