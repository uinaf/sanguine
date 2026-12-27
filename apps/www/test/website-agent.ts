import { strict as assert } from "node:assert";
import type { Page } from "playwright";

export async function watchAgent(page: Page) {
  return page.evaluateHandle(() => {
    const cursor = document.getElementById("cursor");
    const paper = document.getElementById("paper");

    if (!cursor || !paper) {
      throw new Error("Missing canvas or agent cursor");
    }

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tracked = new Set<string>();
    const errors: Array<string> = [];

    function observe() {
      if (!cursor?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        return;
      }

      if (reduced) {
        errors.push("The agent cursor appeared with reduced motion");

        return;
      }

      const paths = document.querySelectorAll<SVGPathElement>(
        '#paper g[data-writer="Planner"] > path[data-ink]',
      );

      const path = paths.item(paths.length - 1);
      const matrix = path?.getScreenCTM();
      const id = path?.parentElement?.getAttribute("data-mark");

      if (!matrix || !id) {
        errors.push("The agent cursor appeared without a stroke");

        return;
      }

      const tip = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);

      if (Math.hypot(tip.x - cursor.offsetLeft, tip.y - cursor.offsetTop) > 1) {
        errors.push(`The cursor missed the tip of ${id}`);
      }

      tracked.add(id);
    }

    const observer = new MutationObserver(observe);
    observer.observe(cursor, { attributes: true });
    observer.observe(paper, { childList: true, subtree: true });
    observe();

    return () => {
      observer.disconnect();

      return { errors, reduced, count: tracked.size };
    };
  });
}

export async function checkStroke(page: Page, keyboard: boolean) {
  const stroke = page.locator('#paper g[data-writer="You"] > path[data-ink]');
  await stroke.waitFor();

  const endpoints = await stroke.evaluate((node, local) => {
    const path = node.closest<SVGPathElement>("path");
    const matrix = path?.getScreenCTM();

    if (!path || !matrix) {
      throw new Error("Missing freehand stroke");
    }

    return [0, path.getTotalLength()].map((length) => {
      const point = path.getPointAtLength(length);
      const position = local ? point : point.matrixTransform(matrix);

      return [Math.round(position.x), Math.round(position.y)];
    });
  }, keyboard);

  if (keyboard) {
    assert.deepEqual(endpoints, [
      [0, -200],
      [80, -160],
    ]);
  } else {
    assert.deepEqual(endpoints, [
      [512, 166],
      [640, 230],
    ]);
  }
}
