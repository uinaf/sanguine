import type { Page } from "playwright";

import type { Cleanup } from "./shared.ts";

export async function eraseOwn(
  first: Page,
  second: Page,
  ids: ReadonlyArray<string>,
): Promise<Cleanup> {
  if (ids.length === 0) {
    return { ok: true, failed: [] };
  }

  if (first.isClosed()) {
    return { ok: false, failed: ids, why: "the page is closed" };
  }

  try {
    await first.locator('[data-tool="select"]').click();
  } catch (error) {
    return {
      ok: false,
      failed: ids,
      why: error instanceof Error ? error.message : "could not choose the select tool",
    };
  }

  const failed: Array<string> = [];

  for (const id of ids) {
    const exists = await first.evaluate(
      (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) !== null,
      id,
    );

    if (!exists) {
      continue;
    }

    let deleted = false;

    for (const fraction of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      const point = await first.evaluate(
        ({ id, fraction }) => {
          const path = document.querySelector<SVGPathElement>(
            `#paper [data-mark="${CSS.escape(id)}"] [data-ink]`,
          );

          const matrix = path?.getScreenCTM();

          if (!path || !matrix || path.getTotalLength() === 0) {
            return null;
          }

          const at = path
            .getPointAtLength(path.getTotalLength() * fraction)
            .matrixTransform(matrix);

          return { x: at.x, y: at.y };
        },
        { id, fraction },
      );

      if (!point) {
        continue;
      }

      await first.mouse.click(point.x, point.y);

      const selected = await first.evaluate(
        (id) =>
          document
            .querySelector(`#paper [data-mark="${CSS.escape(id)}"]`)
            ?.getAttribute("aria-pressed") === "true",
        id,
      );

      if (!selected) {
        await first.keyboard.press("Escape");
        continue;
      }

      await first.keyboard.press("Delete");
      deleted = await first
        .waitForFunction(
          (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) === null,
          id,
          { timeout: 10_000 },
        )
        .then(
          () => true,
          () => false,
        );
      break;
    }

    if (!deleted) {
      failed.push(id);
    }
  }

  if (failed.length > 0) {
    return { ok: false, failed };
  }

  try {
    await first
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor({ timeout: 15_000 });

    if (!second.isClosed()) {
      await second.waitForFunction(
        (ids) =>
          ids.every(
            (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) === null,
          ),
        ids,
        { timeout: 15_000 },
      );
    }
  } catch (error) {
    return {
      ok: false,
      failed: [],
      why: error instanceof Error ? error.message : "the erasure was not saved",
    };
  }

  return { ok: true, failed: [] };
}
