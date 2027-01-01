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

async function seesDrag(moving: Page, watching: Page) {
  const places = await moving.evaluate(
    (selector) =>
      Array.from(document.querySelectorAll<SVGGElement>(selector), (group) => {
        if (group.localName !== "g" || !group.transform) {
          throw new Error("Expected a group for each mark");
        }

        const { e, f } = group.transform.baseVal.getItem(0).matrix;

        return { id: group.dataset["mark"], x: e, y: f };
      }),
    marks,
  );

  await watching.waitForFunction(
    (expected) => {
      const groups = document.querySelectorAll<SVGGElement>("#paper [data-mark]");

      return (
        groups.length === expected.length &&
        expected.every(({ id, x, y }, i) => {
          const group = groups.item(i);
          const { e, f } = group.transform.baseVal.getItem(0).matrix;

          return (
            group.dataset["mark"] === id && Math.abs(e - x) <= 1 / 64 && Math.abs(f - y) <= 1 / 64
          );
        })
      );
    },
    places,
    { timeout: 5000 },
  );
}

/** Three independently authorized pages. Use a disposable empty room. */
export async function sharedHome(desktop: Page, phone: Page, reopen: () => Promise<Page>) {
  for (const page of [desktop, phone]) {
    await page.locator("#controls:not([inert])").waitFor({ state: "attached" });
    assert.equal(await page.locator("#origin path").count(), 60);
    assert.equal(await page.locator(marks).count(), 0);
    assert.ok(await page.getByText("Draw with friends and agents in real time.").isVisible());
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }

  await desktop.mouse.move(550, 214);
  await desktop.mouse.down();
  await desktop.mouse.move(703, 183, { steps: 14 });
  await phone.locator("#peers polyline:not([points=''])").waitFor({ state: "attached" });
  assert.equal(await phone.locator(marks).count(), 0);
  await desktop.mouse.up();
  await phone.locator(marks).waitFor();
  await saved(desktop).waitFor();
  await phone.locator("#peers polyline:not([points=''])").waitFor({ state: "detached" });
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
  await seesDrag(phone, desktop);
  const held = await picture(desktop);
  assert.notEqual(held[0]?.move, before[0]?.move);
  assert.equal(held[0]?.writer, before[0]?.writer);
  await phone.keyboard.press("Escape");
  await phone.mouse.up();
  await seesDrag(phone, desktop);
  assert.deepEqual(await picture(desktop), before);
  assert.deepEqual(await picture(phone), before);

  await phone.mouse.move(start.x, start.y);
  await phone.mouse.down();
  await phone.mouse.move(start.x + 35, start.y - 24, { steps: 6 });
  await phone.mouse.up();
  await desktop.waitForFunction(
    (old) => document.querySelector("#paper [data-mark]")?.getAttribute("data-writer") !== old,
    before[0]?.writer,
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

async function duplicateTogether(desk: Page, phone: Page) {
  const pressed = `${marks}[aria-pressed="true"]`;
  const before = await picture(desk);
  const ids = new Set(before.map(({ id }) => id));
  const originals = async (page: Page) => (await picture(page)).filter(({ id }) => ids.has(id));
  await desk.keyboard.press("Control+d");
  await phone.locator(marks).nth(3).waitFor();
  await saved(desk).waitFor();

  const copies = await desk
    .locator(pressed)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark")));

  assert.equal(copies.length, 2);
  assert.ok(copies.every((id) => !ids.has(id)));
  assert.deepEqual(await originals(desk), before);
  const placed = await picture(phone);
  assert.deepEqual(
    placed.filter(({ id }) => !ids.has(id)).map(({ ink }) => ink),
    before.map(({ ink }) => ink),
  );
  await desk.keyboard.press("ArrowRight");
  await phone.waitForFunction(
    (old) =>
      Array.from(document.querySelectorAll("#paper [data-mark]")).filter(
        (mark, i) => mark.getAttribute("transform") !== old[i],
      ).length === 2,
    placed.map(({ move }) => move),
  );
  await saved(desk).waitFor();
  assert.deepEqual(await picture(phone), await picture(desk));
  assert.deepEqual(await originals(phone), before);
  await desk.keyboard.press("Delete");
  await phone.locator(marks).nth(2).waitFor({ state: "detached" });
  await saved(desk).waitFor();
  assert.deepEqual(await picture(phone), before);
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
  await seesDrag(desk, phone);
  assert.deepEqual(
    await positions(desk),
    before.map(([x, y]) => [x - 92, y + 36]),
  );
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
        (mark, i) =>
          mark.getAttribute("transform") === expected[i]?.move &&
          mark.getAttribute("data-writer") === expected[i]?.writer,
      ),
    moved.map(({ move, writer }) => ({ move, writer })),
  );
  assert.deepEqual(await picture(phone), moved);
  await desk.reload();
  await saved(desk).waitFor();
  assert.deepEqual(await picture(desk), moved);

  await desk.locator('[data-tool="select"]').click();
  await desk.locator(marks).last().press("Enter");
  await desk.locator(marks).first().press("Shift+Enter");
  assert.equal(await desk.locator(pressed).count(), 2);
  await duplicateTogether(desk, phone);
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
