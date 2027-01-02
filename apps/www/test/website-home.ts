import { strict as assert } from "node:assert";
import type { Page } from "playwright";

export async function staticHome(page: Page) {
  assert.equal(await page.locator("#action").count(), 0, "Scripted action on the homepage");
  assert.ok(await page.locator("#tools").evaluate((node) => node.closest("[inert]") !== null));
  assert.ok(await page.locator("#tools").isVisible());
  assert.ok(await page.locator("#example").isVisible());
  assert.match(await page.locator("#fallback").innerText(), /Enable JavaScript to draw/u);
  assert.ok(await page.locator('#fallback a[href="/example/"]').isVisible());
  assert.equal(await page.locator('dialog a[href="/example/"]').count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  return artwork(page, "#example");
}

export async function artwork(page: Page, selector = "#paper #origin") {
  const paths = await page.locator(`${selector} path`).evaluateAll((nodes) =>
    nodes.map((node) => ({
      d: node.getAttribute("d"),
      stroke: getComputedStyle(node).stroke,
      width: getComputedStyle(node).strokeWidth,
      visible: node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    })),
  );

  assert.equal(paths.length, 60);
  assert.equal(new Set(paths.map(({ d }) => d)).size, 60);

  for (const [index, path] of paths.entries()) {
    assert.ok(path.visible && path.d);
    assert.equal(path.stroke, index < 40 ? "rgb(248, 248, 248)" : "rgb(220, 31, 58)");
  }

  return paths;
}

export async function frame(page: Page, drawing = "#origin") {
  if (drawing === "#origin") {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      });
    });
  }

  return page.evaluate((root) => {
    const visibility = { opacityProperty: true, visibilityProperty: true };

    function bounds(selector: string) {
      const boxes = Array.from(document.querySelectorAll(selector))
        .filter((node) => node.checkVisibility(visibility))
        .map((node) => node.getBoundingClientRect());

      if (!boxes.length) {
        throw new Error(`Missing ${selector}`);
      }

      return [
        Math.min(...boxes.map((box) => box.left)),
        Math.min(...boxes.map((box) => box.top)),
        Math.max(...boxes.map((box) => box.right)),
        Math.max(...boxes.map((box) => box.bottom)),
      ];
    }

    return {
      skull: bounds(".brand img"),
      tools: bounds("#tools"),
      wings: bounds(`${root} path:nth-of-type(-n+40)`),
      heart: bounds(`${root} path:nth-of-type(n+41)`),
    };
  }, drawing);
}
