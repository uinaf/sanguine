import { strict as assert } from "node:assert";
import type { Page } from "playwright";

const marks = "#paper [data-mark]";
const saved = (page: Page) => page.locator("#save").filter({ hasText: /^Saved$/u });

async function picture(page: Page) {
  return page.locator(marks).evaluateAll((groups) =>
    groups.map((group) => ({
      id: group.getAttribute("data-mark"),
      writer: group.getAttribute("data-writer"),
      ink: group.querySelector("[data-ink]")?.getAttribute("d"),
      move: group.getAttribute("transform"),
    })),
  );
}

/** Three independently authorized pages. Use a disposable empty room. */
export async function sharedHome(desktop: Page, phone: Page, reopen: () => Promise<Page>) {
  for (const page of [desktop, phone]) {
    await page.locator("#controls:not([inert])").waitFor({ state: "attached" });
    assert.equal(await page.locator("#origin path").count(), 60);
    assert.equal(await page.locator(marks).count(), 0);
    assert.ok(await page.locator(".invitation").isVisible());
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }

  await desktop.mouse.move(550, 214);
  await desktop.mouse.down();
  await desktop.mouse.move(703, 183, { steps: 14 });
  await phone.locator("#paper polyline:not([points=''])").waitFor({ state: "attached" });
  assert.equal(await phone.locator(marks).count(), 0);
  await desktop.mouse.up();
  await phone.locator(marks).waitFor();
  await saved(desktop).waitFor();
  await phone.locator("#paper polyline:not([points=''])").waitFor({ state: "detached" });
  const before = await picture(desktop);
  assert.equal(before.length, 1);
  assert.deepEqual(await picture(phone), before);

  await phone.locator('[data-tool="select"]').click();

  const start = await phone.locator(`${marks} [data-ink]`).evaluate((path: SVGPathElement) => {
    const matrix = path.getScreenCTM();

    if (!matrix) {
      throw new Error("The shared stroke has no position");
    }

    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);

    return { x: point.x, y: point.y };
  });

  await phone.mouse.move(start.x, start.y);
  await phone.mouse.down();
  await phone.mouse.move(start.x + 35, start.y - 24, { steps: 6 });
  await phone.mouse.up();
  await desktop.waitForFunction(
    (old) => document.querySelector("#paper [data-mark]")?.getAttribute("transform") !== old,
    before[0]?.move,
  );
  await saved(phone).waitFor();
  const after = await picture(desktop);
  assert.equal(after.length, 1);
  assert.equal(after[0]?.id, before[0]?.id);
  assert.equal(after[0]?.ink, before[0]?.ink);
  assert.notEqual(after[0]?.move, before[0]?.move);
  assert.notEqual(after[0]?.writer, before[0]?.writer);
  assert.deepEqual(await picture(phone), after);

  const fresh = await reopen();

  for (const page of [desktop, phone, fresh]) {
    if (page !== fresh) {
      await page.reload();
    }

    await page.locator(marks).waitFor();
    await saved(page).waitFor();
    assert.deepEqual(await picture(page), after);
  }
}
