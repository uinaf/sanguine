import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "playwright";
import { check, picture, verifyDownload, type Picture } from "./website-drawing.ts";

async function activate(page: Page, control: Locator, keyboard: boolean) {
  await control.waitFor();

  if (!keyboard) {
    return control.click();
  }

  for (let i = 0; i < 90; i++) {
    if (await control.evaluate((element) => element === document.activeElement)) {
      return page.keyboard.press("Enter");
    }

    await page.keyboard.press("Tab");
  }

  assert.fail(`Cannot reach ${control} with Tab`);
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

async function feather(page: Page, group: Locator) {
  const point = await group.evaluate((node) => {
    const path = node.querySelector<SVGPathElement>("path[data-ink]");
    const matrix = path?.getScreenCTM();

    if (!path || !matrix) {
      throw new Error("Missing feather");
    }

    for (let i = 1; i < 100; i++) {
      const p = path.getPointAtLength((path.getTotalLength() * i) / 100).matrixTransform(matrix);
      const x = Math.round(p.x);
      const y = Math.round(p.y);

      if (document.elementFromPoint(x, y)?.closest("g") === node) {
        return { x, y };
      }
    }

    throw new Error(`Cannot drag ${node.getAttribute("data-mark")}`);
  });

  await drag(page, point.x, point.y, 0, 32);
}

export async function play(
  page: Page,
  keyboard: boolean,
  prefix: string,
  example: Picture,
  red?: string,
) {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).and(page.locator(":enabled"));

  const press = (name: string) => activate(page, button(name), keyboard);
  const groups = page.locator("#paper g[data-mark]");
  const heart = await picture(page);
  assert.deepEqual(
    heart.map((mark) => mark.ink),
    example.slice(40).map((mark) => mark.ink),
  );
  assert.ok(heart.every((mark) => mark.writer === "Setup"));

  if (keyboard) {
    await press("Zoom out");
    await press("Zoom out");
  } else {
    await press("Pen");
    await drag(page, 512, 166, 128, 64);
    await groups.nth(20).waitFor();
    await press("Select");
  }

  const base = await picture(page);
  assert.equal(base.length, keyboard ? 20 : 21);
  check("before agent", base.slice(0, 20), heart);

  if (!keyboard) {
    const free = base[20];
    assert.ok(free && free.writer === "You");
    assert.equal(free.ink.color, "white");

    const endpoints = await groups.nth(20).evaluate((node) => {
      const path = node.querySelector<SVGPathElement>("path[data-ink]");
      const matrix = path?.getScreenCTM();

      if (!path || !matrix) {
        throw new Error("Missing freehand stroke");
      }

      return [0, path.getTotalLength()].map((length) => {
        const point = path.getPointAtLength(length).matrixTransform(matrix);

        return [Math.round(point.x), Math.round(point.y)];
      });
    });

    assert.deepEqual(endpoints, [
      [512, 166],
      [640, 230],
    ]);
  }

  await press("Draw with agent");
  await button("Restart room").waitFor();
  const planned = await picture(page);
  const wings = planned.slice(0, 40);
  check("planner", planned.slice(40), base);
  assert.deepEqual(
    wings.map((mark) => mark.ink),
    example.slice(0, 40).map((mark) => mark.ink),
  );
  assert.ok(wings.every((mark) => mark.writer === "Planner"));
  await page.context().setOffline(true);
  const saved = structuredClone(planned);
  const status = page.locator("#save");

  if (!keyboard) {
    await press("How it works");
    await press("Pause connection");
    await status.filter({ hasText: "Paused · 0 waiting" }).waitFor();
    assert.ok(await page.locator("#action").isDisabled());
  }

  for (const [index, mark] of saved.slice(0, 5).entries()) {
    const group = groups.nth(index);

    if (keyboard) {
      await activate(page, group, true);
      await page.keyboard.press("Shift+ArrowRight");
      mark.ink.x = 10;
      await group.and(page.locator('[data-writer="You"]')).waitFor();
    } else {
      await feather(page, group);
      mark.ink.y = 25;
      await status.filter({ hasText: `Paused · ${index + 1} waiting` }).waitFor();
    }

    mark.writer = "You";
  }

  if (!keyboard) {
    check("paused", await picture(page), planned);
    await page.screenshot({ path: `${prefix}-paused.png` });
    await press("How it works");
    assert.ok(await page.locator("#download").isDisabled());
    await press("Resume connection");
  }

  await status.filter({ hasText: "Saved in this tab" }).waitFor();
  await button("Restart room").waitFor();
  await writeFile(`${prefix}-expected.json`, JSON.stringify(saved, null, 2));
  check("edited", await picture(page), saved);
  await page.screenshot({ path: `${prefix}-edited.png` });
  await press("Restart room");
  await button("Undo agent").waitFor();
  check("restarted", await picture(page), saved);
  await press("Undo agent");
  await page.locator('#paper g[data-writer="Planner"]').first().waitFor({ state: "detached" });
  check(
    "undo",
    await picture(page),
    saved.filter((mark) => mark.writer !== "Planner"),
  );
  await press("How it works");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    press("Download saved drawing"),
  ]);

  const path = `${prefix}-receipt.json`;
  await download.saveAs(path);
  await verifyDownload(path, saved, red);
  await page.keyboard.press("Escape");
}
