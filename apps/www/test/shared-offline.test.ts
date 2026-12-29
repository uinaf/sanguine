import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

test("offline reopening keeps a shared stroke for its author to review exactly once", async () => {
  vi.stubEnv("NODE_ENV", "production");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "shared"), "offline");
  expect(html).not.toMatch(/Private · This device|stay private|stays in this browser/u);
  expect(html).toContain("Shared rehearsal");
  const file = join(dir.path, "drawing.db");
  await using browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(8000);
  await using original = await rehearsal(file, html, assets);
  const first = await context.newPage();
  const author = await joinRoom(first, original.url);
  await expect
    .poll(() =>
      first.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
    )
    .toBe("activated");
  await original[Symbol.asyncDispose]();
  await first.getByText("Offline", { exact: true }).waitFor();
  await first.mouse.move(88, 220);
  await first.mouse.down();
  await first.mouse.move(123, 245);
  await first.mouse.up();
  await first.locator('#save[title="Changes waiting on this device."]').waitFor();
  const [stroke] = await picture(first);
  expect(stroke).toBeDefined();
  await first.close();

  const page = await context.newPage();
  expect((await page.goto(original.url))?.fromServiceWorker()).toBe(true);
  await page.getByText("Offline", { exact: true }).waitFor();
  expect(await page.locator("#controls[inert]").count()).toBe(1);

  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();

    return (await Promise.all(keys.map(async (key) => (await caches.open(key)).keys())))
      .flat()
      .map((request) => new URL(request.url).pathname);
  });

  expect(cached).toContain("/offline-shell.html");
  expect(cached.some((path) => path.endsWith(".wasm"))).toBe(true);
  expect(
    cached.filter((path) => !path.startsWith("/_astro/") && !path.startsWith("/fonts/")),
  ).toEqual(["/offline-shell.html"]);
  await using live = await rehearsal(file, html, assets, original.port);
  const observer = await browser.newPage();
  await joinRoom(observer, live.url);
  await page.getByRole("button", { name: "Check unsaved edits" }).click();
  await page.getByRole("heading", { name: "Add stroke · Never sent" }).waitFor();
  const send = page.getByRole("button", { name: "Send this edit" });
  await send.waitFor();
  expect(await picture(observer)).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await send.click();
  await expect.poll(() => picture(observer)).toMatchObject([{ writer: author, ink: stroke?.ink }]);
  await page.reload();
  await page.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(page)).toEqual(await picture(observer));
  expect(await page.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);
});
