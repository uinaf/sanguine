import type { Page } from "playwright";
import { array, object, optional, parse, unknown } from "valibot";
import { expect } from "vite-plus/test";

const Rows = array(object({ edits: optional(array(unknown()), []) }));

async function countEdits(page: Page, canvas: string) {
  const rows = await page.evaluate(async (name) => {
    const open = indexedDB.open(`sanguine ${name}`);

    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });

    try {
      const read = db.transaction("tabs").objectStore("tabs").getAll();

      return await new Promise<unknown>((resolve, reject) => {
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
    } finally {
      db.close();
    }
  }, canvas);

  return parse(Rows, rows).reduce((sum, row) => sum + row.edits.length, 0);
}

/** Leave less room than the initial cards need, without exceeding the limit for one title. */
export async function fillPage(page: Page, canvas: string) {
  const input = page.locator("article input").last();

  for (let at = 0; at < 8; at += 1) {
    await input.fill("x".repeat(65_330) + at);
    await input.press("Enter");
    await expect.poll(() => countEdits(page, canvas)).toBe(at + 1);
  }
}
