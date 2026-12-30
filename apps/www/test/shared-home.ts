import { strict as assert } from "node:assert";
import type { Page } from "playwright";
import type { openRestricted } from "./restricted-host.ts";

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

async function positions(page: Page) {
  return page.locator(`${marks} [data-ink]`).evaluateAll((paths) =>
    paths.map((path) => {
      const { left, top } = path.getBoundingClientRect();

      return [Math.round(left), Math.round(top)] as const;
    }),
  );
}

/** Move both strokes, then erase them while offline. Reopening leaves one choice. */
export async function editTogether(
  desk: Page,
  phone: Page,
  host: Awaited<ReturnType<typeof openRestricted>>,
) {
  await saved(desk).waitFor();
  const before = await positions(desk);
  assert.equal(before.length, 2);
  const pressed = `${marks}[aria-pressed="true"]`;
  await desk.locator('[data-tool="select"]').click();
  await desk.mouse.move(360, 90);
  await desk.mouse.down();
  await desk.mouse.move(950, 600, { steps: 5 });
  await desk.mouse.up();
  assert.equal(await desk.locator(pressed).count(), 2);

  await desk.mouse.move(540, 505);
  await desk.mouse.down();
  await desk.mouse.move(448, 541, { steps: 6 });
  await desk.mouse.up();
  await saved(desk).waitFor();
  const moved = await picture(desk);
  assert.deepEqual(
    await positions(desk),
    before.map(([x, y]) => [x - 92, y + 36]),
  );
  await phone.waitForFunction(
    (expected) =>
      Array.from(document.querySelectorAll("#paper [data-mark]")).every(
        (mark, i) => mark.getAttribute("transform") === expected[i],
      ),
    moved.map(({ move }) => move),
  );
  assert.deepEqual(await picture(phone), moved);
  await desk.reload();
  await saved(desk).waitFor();
  assert.deepEqual(await picture(desk), moved);

  await desk.locator('[data-tool="select"]').click();
  await desk.locator(marks).first().press("Enter");
  await desk.locator(marks).last().press("Shift+Enter");
  assert.equal(await desk.locator(pressed).count(), 2);

  await host.kill();
  await desk.locator("#save").filter({ hasText: "Offline" }).waitFor();
  await desk.keyboard.press("Delete");
  await desk.locator("#save").filter({ hasText: "Offline · On device" }).waitFor();
  assert.equal(await desk.locator(marks).count(), 0);
  const profile = desk.context();
  await desk.close();
  await host.start();
  const back = await profile.newPage();
  await back.goto(host.origin);
  const send = back.getByRole("button", { name: "Send now" });
  await send.waitFor();
  assert.equal(await back.locator("#pending").innerText(), "Unsaved change");
  await saved(phone).waitFor();
  assert.deepEqual(await picture(phone), moved);

  await send.click();
  await saved(back).waitFor();
  await phone.locator(marks).first().waitFor({ state: "detached" });
  await phone.reload();
  await saved(phone).waitFor();
  assert.equal(await phone.locator(marks).count(), 0);
  assert.equal(await phone.locator("#origin path").count(), 60);
}
