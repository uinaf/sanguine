import { strict as assert } from "node:assert";
import type { Page } from "playwright";

export async function observeWorker(page: Page) {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        window.addEventListener(
          "fail-room",
          () => {
            this.dispatchEvent(new ErrorEvent("error", { message: "Interrupted room" }));
          },
          { once: true },
        );
      }
    };
  });
}

export async function loseWorker(page: Page, prefix: string) {
  const open = page.getByRole("button", { name: "How it works" });
  await open.click();
  await page.getByRole("button", { name: "Pause connection" }).click();
  await page.locator("#save").filter({ hasText: "Paused" }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("fail-room")));
  await page.getByText("Room stopped", { exact: true }).waitFor({ timeout: 3000 });
  assert.ok(await page.locator("#action").isHidden());
  assert.ok(await page.locator("#tools").evaluate((tools) => tools.hasAttribute("inert")));
  await open.click();
  assert.ok(await page.locator("#pause").isDisabled());

  const [receipt] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download saved drawing" }).click(),
  ]);

  await receipt.saveAs(`${prefix}-stopped.json`);
  await page.keyboard.press("Escape");
}
