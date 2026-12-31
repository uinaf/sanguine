import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "playwright";
import { checkStroke, watchAgent } from "./website-agent.ts";
import { check, picture, verifyDownload, type Picture } from "./website-drawing.ts";
import { delayed } from "./website-frames.ts";
import { keyboardPath, mousePath, trace } from "./website-trace.ts";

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

export async function shortLayout(page: Page, url: string) {
  for (const [width, height] of [
    [568, 320],
    [667, 375],
    [844, 501],
    [1024, 600],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.locator("#action:enabled").waitFor();
    await page.locator("#swatch").tap();
    const { wings, heart } = await delayed(page);
    assert.ok(wings && heart);
    const artwork: Array<Array<number>> = [wings, heart];

    for (const selector of [".room-info", "#hint", "#action", "#tools", "#colors"]) {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box);

      for (const bounds of artwork) {
        const [left, top, right, bottom] = bounds;
        assert.ok(
          left !== undefined && top !== undefined && right !== undefined && bottom !== undefined,
        );
        assert.ok(
          box.x + box.width <= left ||
            box.x >= right ||
            box.y + box.height <= top ||
            box.y >= bottom,
          `${width}×${height}: ${selector} overlaps artwork`,
        );
      }
    }

    await page.locator("#white").tap();
    assert.equal(await page.locator("#white").getAttribute("aria-pressed"), "true");
  }
}

export async function tapPen(page: Page, width: number) {
  const pen = page.getByRole("button", { name: "Pen", exact: true });
  assert.equal(await pen.getAttribute("aria-pressed"), "true");
  await pen.tap();
  await page.touchscreen.tap(width / 2, 240);
  const dot = page.locator('#paper g[data-writer="You"] path[data-ink]');
  await dot.waitFor({ state: "attached" });
  assert.equal(await dot.getAttribute("stroke"), "#dc1f3a");
  assert.equal(
    await page.locator("#paper").evaluate((svg) => getComputedStyle(svg).outlineStyle),
    "none",
  );

  const position = await dot.evaluate((path: SVGPathElement) => {
    const matrix = path.getScreenCTM();

    if (!matrix) {
      throw new Error("Missing touch transform");
    }

    const point = path.getPointAtLength(0).matrixTransform(matrix);

    return [Math.round(point.x), Math.round(point.y)];
  });

  assert.deepEqual(position, [width / 2, 240]);
  await page.locator("#save").filter({ hasText: "Saved in this tab" }).waitFor();
}

export async function tapHand(page: Page, width: number) {
  const paper = page.locator("#paper");
  const opening = await paper.getAttribute("viewBox");
  assert.ok(opening);
  await page.getByRole("button", { name: "Hand", exact: true }).tap();
  await page.touchscreen.tap(width / 2, 240);
  assert.equal(await paper.getAttribute("viewBox"), opening, "Hand tap moved the view");
  await paper.dispatchEvent("wheel", { deltaX: 40, deltaY: 0, clientX: 120, clientY: 180 });
  assert.equal(await paper.getAttribute("viewBox"), opening, "horizontal wheel moved the view");
  await page.getByRole("button", { name: "Draw with agent" }).tap();
  await page.locator('#paper g[data-writer="Planner"]').first().waitFor();
  assert.equal(
    await paper.getAttribute("viewBox"),
    opening,
    "agent changed the view after Hand tap",
  );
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
  const narrow = page.viewportSize()?.width === 390;

  const swatch = page
    .getByRole("group", { name: "Drawing tools" })
    .getByRole("button", { name: "Ink color: red" });

  await activate(page, swatch, keyboard);
  await press("White ink");
  assert.ok(await page.getByRole("button", { name: "Ink color: white" }).isVisible());
  assert.ok(await page.getByRole("button", { name: "Red ink" }).isHidden());
  assert.equal(await page.locator("#fit").innerText(), narrow ? "99%" : "84%");
  await press("Fit drawing");
  assert.equal(await page.locator("#fit").innerText(), "100%");

  if (keyboard) {
    await press("Zoom in");
    assert.equal(await page.locator("#fit").innerText(), narrow ? "170%" : "120%");
  }

  const preview = page.locator("#plan path");
  assert.equal(await preview.count(), 40);
  assert.ok(await preview.first().isVisible());
  assert.equal(
    await preview.first().evaluate((path) => getComputedStyle(path).strokeDasharray),
    "none",
  );

  const monitor = await watchAgent(page);

  if (!keyboard) {
    const paper = page.locator("#paper");
    const fitted = await paper.getAttribute("viewBox");
    await press("Hand");
    await drag(page, 512, 166, 60, 40);
    assert.notEqual(await paper.getAttribute("viewBox"), fitted, "Hand drag did not pan");
    await page.mouse.click(512, 166);
    await press("Draw with agent");
    assert.equal(await paper.getAttribute("viewBox"), fitted, "agent did not fit after pan");
    await page.locator('#paper g[data-writer="Planner"]').nth(7).waitFor();
    await page.locator("#cursor").waitFor();
  }

  await press("Pen");
  assert.equal(
    await page.locator("#paper").evaluate((svg) => getComputedStyle(svg).outlineStyle),
    keyboard ? "solid" : "none",
  );

  const intervals = await trace(page, keyboard, red === "drop");

  await checkStroke(page, keyboard);
  const drawing = await picture(page);
  const human = drawing.filter((mark) => mark.writer === "You");
  const id = human[0]?.id;
  assert.ok(id, "Missing pen stroke");

  const free = {
    id,
    writer: "You",
    ink: { d: keyboard ? keyboardPath : mousePath, color: "white" as const, width: 4, x: 0, y: 0 },
  };

  check("Pen trace", human, [free]);
  check(
    "drawing",
    drawing.filter((mark) => mark.writer === "Setup"),
    heart,
  );

  if (!keyboard) {
    const ghost = page.locator("#plan path").first();
    assert.ok(await ghost.isVisible());
    assert.notEqual(await ghost.evaluate((path) => getComputedStyle(path).strokeDasharray), "none");
    await page.screenshot({ path: `${prefix}-drawing.png` });
    assert.ok(await page.locator("#cursor").isVisible());
    assert.ok((await page.locator('#paper g[data-writer="Planner"]').count()) < 40);
  }

  await press("Select");

  if (keyboard) {
    await press("Draw with agent");
  }

  await button("Restart room").waitFor();
  assert.equal(await page.locator("#fit").innerText(), "100%");
  assert.ok(await page.locator("#plan").isHidden());
  const cursor = await monitor.evaluate((finish) => finish());
  await monitor.dispose();
  assert.equal(cursor.reduced, keyboard);
  assert.deepEqual(cursor.errors, []);
  assert.ok(keyboard ? cursor.count === 0 : cursor.count > 1, JSON.stringify(cursor));
  assert.ok(await page.locator("#cursor").isHidden());

  const planned = await picture(page);
  const wings = planned.slice(0, 40);

  const clipped = await groups.evaluateAll((nodes) =>
    nodes
      .filter((node) => {
        const rect = node.getBoundingClientRect();

        return (
          rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight
        );
      })
      .map((node) => node.getAttribute("data-mark")),
  );

  assert.deepEqual(clipped, []);
  check("planner", planned.slice(40), [...heart, free]);
  assert.deepEqual(
    wings.map((mark) => mark.ink),
    example.slice(0, 40).map((mark) => mark.ink),
  );
  assert.ok(wings.every((mark) => mark.writer === "Planner"));
  await page.context().setOffline(true);
  const saved = structuredClone([...wings, ...heart, free]);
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
    check("paused", await picture(page), saved);
    const last = saved[4];
    assert.ok(last);
    await activate(page, groups.nth(4), true);

    for (const count of [6, 7]) {
      await page.keyboard.press("ArrowRight");
      last.ink.x++;
      await status.filter({ hasText: `Paused · ${count} waiting` }).waitFor();
      check(`paused edit ${count}`, await picture(page), saved);
    }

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

  if (red === "mark") {
    await page.locator(`#paper g[data-mark="${free.id}"]`).evaluate((group) => group.remove());
  }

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

  return intervals;
}
