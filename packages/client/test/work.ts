import type { Page } from "playwright";

declare global {
  /** Gives the layouts and the writes since the last call. */
  var takeWork: () => { layouts: number; writes: Record<string, number> };
}

/**
 * Counts the work inside one element of the page. A browser lays the drawing out again when the size
 * of a path is read after a change, so each such read counts as a layout.
 */
export async function countWork(page: Page, selector: string): Promise<void> {
  await page.locator(selector).evaluate((within) => {
    const observer = new MutationObserver(() => {});
    observer.observe(within, {
      ...{ subtree: true, childList: true, attributes: true },
    });

    const work = { layouts: 0, writes: new Map<string, number>() };

    const count = () => {
      const records = observer.takeRecords();

      for (const { type, attributeName } of records) {
        const name = attributeName ?? type;
        work.writes.set(name, (work.writes.get(name) ?? 0) + 1);
      }

      return records.length;
    };

    SVGPathElement.prototype.getBBox = function (options) {
      work.layouts += count() ? 1 : 0;

      return SVGGraphicsElement.prototype.getBBox.call(this, options);
    };

    window.takeWork = () => {
      count();
      const taken = { layouts: work.layouts, writes: Object.fromEntries(work.writes) };
      work.layouts = 0;
      work.writes.clear();

      return taken;
    };
  });
}
