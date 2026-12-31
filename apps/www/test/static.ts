import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { stat } from "node:fs/promises";
import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { staticHome } from "./website-home.ts";

const file = new URL("../dist/index.html", import.meta.url);
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const browser = await launchBrowser().catch((error: unknown) => {
  if (Error.isError(error) && error.name === CouldNotRun.name) {
    process.stderr.write(`${error.message}\n`);
    process.exit(exit.couldNotRun);
  }

  throw error;
});

try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      viewport: { width, height: 844 },
    });

    await page.route("https://sanguine.build/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      await route.fulfill({
        path: new URL(`.${path}${path.endsWith("/") ? "index.html" : ""}`, file).pathname,
      });
    });
    await page.goto("https://sanguine.build/");
    assert.equal(await page.locator('meta[name="revision"]').getAttribute("content"), revision);
    await staticHome(page);
    await page.goto("https://sanguine.build/example/");
    assert.equal(await page.locator('meta[name="revision"]').getAttribute("content"), revision);
    const text = await page.locator("main").innerText();
    assert.match(text, /40 strokes/u);
    assert.match(text, /feather you moved stays/u);
    assert.match(text, /restarting the room reopens the drawing saved in this tab/u);
    assert.match(text, /Reloading the page clears it/u);
    assert.match(text, /Enable JavaScript to draw/u);
    assert.match(await page.locator("header").innerText(), /Private demo/u);
    assert.ok(await page.locator("#tools").isVisible());
    assert.ok(await page.locator("#controls").evaluate((node) => node.hasAttribute("inert")));
    assert.ok(await page.locator("#action").isDisabled());
    assert.ok(await page.locator('#fallback a[href="/docs/limits/"]').isVisible());
    assert.equal(await page.locator("#fallback path[stroke='#f8f8f8']").count(), 40);
    assert.equal(await page.locator("#fallback path[stroke='#dc1f3a']").count(), 20);
    assert.equal(await page.locator("#studio").isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Docs" }).getAttribute("href"), "/docs/");

    for (const name of ["Source", "Starter", "Server process-kill test"]) {
      const link = page.getByRole("link", { name, exact: true });
      assert.ok(await link.isVisible());
      assert.ok((await link.getAttribute("href"))?.includes(revision));
    }

    assert.equal(
      await page.locator("html").evaluate((html) => html.scrollWidth <= html.clientWidth),
      true,
    );
    await page.close();
  }

  process.stdout.write(`Static page: ${revision}, ${(await stat(file)).size} HTML bytes\n`);
} finally {
  await browser.close();
}
