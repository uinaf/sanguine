import { strict as assert } from "node:assert";
import type { Page } from "playwright";

declare global {
  interface Window {
    websiteFrame?: { firstFrameMs: number; first: ReturnType<typeof geometry> };
  }
}

function geometry(recordFirst: boolean) {
  const visibility = { opacityProperty: true, visibilityProperty: true };

  function bounds(selector: string) {
    const boxes = Array.from(document.querySelectorAll(selector))
      .filter((node) => node.checkVisibility(visibility))
      .map((node) => node.getBoundingClientRect());

    if (!boxes.length) {
      return null;
    }

    return [
      Math.min(...boxes.map((box) => box.left)),
      Math.min(...boxes.map((box) => box.top)),
      Math.max(...boxes.map((box) => box.right)),
      Math.max(...boxes.map((box) => box.bottom)),
    ].map((n) => Math.round(n * 10) / 10);
  }

  const measure = () => ({
    heart: bounds('#fallback path[stroke="#dc1f3a"], #paper g[data-writer="Setup"] path[data-ink]'),
    tools: bounds("#tools"),
  });

  if (recordFirst) {
    requestAnimationFrame(() => {
      window.websiteFrame = { firstFrameMs: Math.round(performance.now()), first: measure() };
    });
  }

  return measure();
}

export async function firstFrame(page: Page) {
  await page.addInitScript(geometry, true);
}

export async function startup(page: Page) {
  const frame = await page.waitForFunction(() => window.websiteFrame);
  const snapshot = await frame.jsonValue();
  assert.ok(snapshot, "Missing first frame");
  const ready = await page.evaluate(geometry, false);

  const sizes = await Promise.all(
    (await page.requests())
      .filter((r) => /^https?:/u.test(r.url()) && !r.failure())
      .map((r) => r.sizes()),
  );

  const transferBytes = sizes.reduce((n, s) => n + s.responseBodySize + s.responseHeadersSize, 0);

  return { ...snapshot, transferBytes, ready };
}

export async function delayed(page: Page) {
  return page.evaluate(geometry, false);
}
