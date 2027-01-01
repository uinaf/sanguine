import { setTimeout as sleep } from "node:timers/promises";
import type { Page } from "playwright";

/** `page.waitForFunction` takes the promise of an async check for a yes, so it never waits for one. */
export async function waitUntil(
  page: Page,
  check: (given: string) => Promise<boolean>,
  given = "",
): Promise<void> {
  const deadline = performance.now() + 8000;

  while (!(await page.evaluate(check, given))) {
    if (performance.now() > deadline) {
      throw new Error(`The page never got there: ${check}`);
    }

    await sleep(20);
  }
}
