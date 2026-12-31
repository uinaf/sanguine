import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { openHome } from "../../apps/www/test/home-host.ts";

const rectangle = (page: Page) =>
  page.locator("[data-mark] [data-ink]").evaluate((path: SVGPathElement) => {
    const { x, y, width, height } = path.getBBox();

    return { x, y, width, height };
  });

test("the resize shortcut in the canvas description widens a rectangle for both people", async () => {
  const { visit } = await openHome();
  const page = await visit("ann@example.org", 1280);
  const peer = await visit("ben@example.org", 390);

  await page.locator("#menu").click();
  await page.getByRole("button", { name: "How to draw" }).click();
  await page.getByText("Keyboard shortcuts").click();
  const help = page.getByRole("dialog").locator("p").filter({ hasText: "Alt" });

  expect(await help.count(), "the shortcut is in the help").toBe(1);
  expect(await help.isVisible()).toBe(true);
  expect(await help.innerText()).toMatch(/Alt.*arrow key.*resize.*rectangle or ellipse/u);
  const description = await page.locator("#paper").getAttribute("aria-describedby");

  expect(description?.split(/\s+/u)).toContain(await help.getAttribute("id"));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Rectangle" }).click();
  await page.mouse.move(300, 250);
  await page.mouse.down();
  await page.mouse.move(450, 350);
  await page.mouse.up();
  const before = await rectangle(peer);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Alt+ArrowRight");
  const wider = { ...before, width: before.width + 1 };

  expect(await rectangle(page)).toEqual(wider);
  await expect.poll(() => rectangle(peer)).toEqual(wider);
});
