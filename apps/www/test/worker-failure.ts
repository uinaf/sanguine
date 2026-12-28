import { strict as assert } from "node:assert";
import type { Page } from "playwright";

export async function recoverEdit(page: Page) {
  await page.getByRole("button", { name: "Pen", exact: true }).click();
  await page.mouse.move(140, 280);
  await page.mouse.down();
  await page.locator("#paper").evaluate((paper) => {
    const samples = Array.from({ length: 16_000 }, (_, index) => ({
      x: 140 + (index % 60),
      y: 280 + (index % 23),
    }));

    paper.addEventListener(
      "pointermove",
      (move) => Object.defineProperty(move, "getCoalescedEvents", { value: () => samples }),
      { capture: true, once: true },
    );
  });
  await page.mouse.move(165, 290);
  await page.mouse.up();
  const problem = page.locator("#problem");
  await problem.filter({ hasText: "Edit failed" }).waitFor({ timeout: 3000 });
  await page.mouse.move(140, 280);
  await page.mouse.down();
  await page.mouse.move(170, 300);
  await page.mouse.up();
  await page.locator('#paper g[data-writer="You"]').waitFor();
  await problem.waitFor({ state: "hidden", timeout: 3000 });
  await page.locator("#save").filter({ hasText: "Saved in this tab" }).waitFor();
}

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
