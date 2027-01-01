import { strict as assert } from "node:assert";
import type { Browser, Page } from "playwright";
import { picture } from "./website-drawing.ts";
import { stationary } from "./website-frames.ts";
import { waitUntil } from "./wait-until.ts";

const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const desktop = { width: 1280, height: 844 };

export async function staticHome(page: Page) {
  assert.equal(await page.locator("#action").count(), 0, "Scripted action on the private homepage");
  assert.ok(await page.locator("#tools").evaluate((node) => node.closest("[inert]") !== null));
  assert.ok(await page.locator("#tools").isVisible());
  assert.ok(await page.locator("#example").isVisible());
  assert.match(await page.locator("#fallback").innerText(), /Enable JavaScript to draw/u);
  assert.ok(await page.locator('#fallback a[href="/example/"]').isVisible());
  assert.equal(await page.locator('#options a[href="/example/"]').count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  return artwork(page, "#example");
}

async function artwork(page: Page, selector = "#paper #origin") {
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

async function frame(page: Page, drawing = "#origin") {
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

async function ready(page: Page) {
  await page.locator("#paper #origin path").first().waitFor({ state: "attached" });
  await page.locator("#controls:not([inert]) #tools").waitFor();
  await page.locator("#loading").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#action").count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function labels(page: Page) {
  await page.locator(".brand, .sdk").evaluateAll((links) => {
    for (const link of links) {
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    }
  });

  const selectors = ["#save", ".sheet > span:first-child", ".brand"];

  if (page.viewportSize()?.width === portrait.width) {
    selectors.push(".sdk");
  }

  for (const selector of selectors) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box && box.width && box.height, `Missing label ${selector}`);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  }
}

async function controls(page: Page) {
  await page.locator("#swatch").tap();
  await page.locator("#white").tap();
  assert.equal(await page.locator("#white").getAttribute("aria-pressed"), "true");
  await page.locator("#menu").tap();
  await page.locator('#options a[href="/example/"]').waitFor();
  await page.locator("#about").tap();
  await page.locator("dialog button").tap();
  await page.locator("dialog").waitFor({ state: "hidden" });

  await page.locator("#menu").tap();
  await page.locator("#in").tap();
  assert.equal(await page.locator("#fit").textContent(), "120%");
  await page.locator("#fit").tap();
  assert.equal(await page.locator("#fit").textContent(), "100%");

  await page.locator("#options").waitFor({ state: "hidden" });
}

async function edit(page: Page) {
  await page.locator('[data-tool="eraser"]').tap();

  for (const index of [0, 40]) {
    const { x, y } = await page
      .locator("#origin path")
      .nth(index)
      .evaluate((path: SVGPathElement) => {
        const matrix = path.getScreenCTM();

        if (!matrix) {
          throw new Error("Original stroke has no screen position");
        }

        const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);

        return { x: point.x, y: point.y };
      });

    await page.touchscreen.tap(x, y);
  }

  assert.ok(await page.locator("#undo").isDisabled());
  await page.locator('[data-tool="pen"]').tap();
  await page.mouse.move(155, 240);
  await page.mouse.down();
  await page.mouse.move(235, 260, { steps: 5 });
  await page.mouse.up();
  const ink = page.locator("#paper g[data-mark] path[data-ink]");
  const saved = page.locator("#save").filter({ hasText: "Saved on this device" });
  await ink.waitFor();
  await saved.waitFor();
  const drawn = await picture(page);
  assert.equal(drawn.length, 1);
  assert.equal(drawn[0]?.ink.color, "red");

  const endpoints = await ink.evaluate((path: SVGPathElement) => {
    const matrix = path.getScreenCTM();

    if (!matrix) {
      throw new Error("Stroke has no screen position");
    }

    return [0, path.getTotalLength()].map((distance) => {
      const point = path.getPointAtLength(distance).matrixTransform(matrix);

      return [Math.round(point.x), Math.round(point.y)];
    });
  });

  assert.deepEqual(
    endpoints,
    [
      [155, 240],
      [235, 260],
    ],
    "Misplaced stroke",
  );
  await page.locator("#undo").tap();
  await ink.waitFor({ state: "detached" });
  await page.locator("#redo").tap();
  await ink.waitFor();
  await saved.waitFor();
  assert.deepEqual(await picture(page), drawn, "Redo changed the stroke");

  return drawn;
}

async function failWrite(page: Page) {
  await page.evaluate(() => {
    const put = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "put");

    if (!put) {
      throw new Error("Missing IndexedDB put");
    }

    IDBObjectStore.prototype.put = () => {
      Object.defineProperty(IDBObjectStore.prototype, "put", put);
      throw new DOMException("Storage full", "QuotaExceededError");
    };
  });
  await page.touchscreen.tap(195, 215);
  await page.locator("#retry").waitFor();
  assert.equal(await page.locator("#save").innerText(), "Not saved");
  assert.ok(await page.locator("#loading").innerText());
}

async function retryWrite(page: Page) {
  await failWrite(page);
  await page.locator("#discard").tap();
  await page.locator("#retry").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#paper g[data-mark]").count(), 1);
  await failWrite(page);
  await page.locator("#retry").tap();
  await page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();
  assert.equal(await page.locator("#paper g[data-mark]").count(), 2);
}

const ids = (tab: Page) =>
  tab
    .locator("[data-mark]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark")));

export async function homepage(browser: Browser, url: string, revision: string, prefix: string) {
  const context = await browser.newContext({ viewport: portrait, hasTouch: true });
  context.setDefaultTimeout(15_000);
  const errors: Array<string> = [];
  context.on("weberror", (event) => errors.push(event.error().message));
  await context.tracing.start({ screenshots: true, snapshots: true });
  let loaded = false;

  async function open(page: Page, reload = false) {
    const response = reload ? await page.reload() : await page.goto(url);
    assert.ok(response);

    if (page.context() !== context || !loaded || response.status() !== 304) {
      assert.equal(response.status(), 200);
    }

    assert.equal(response.request().redirectedFrom(), null);
    assert.equal(page.url(), url);
    assert.equal(await page.locator('meta[name="revision"]').getAttribute("content"), revision);

    if (page.context() === context) {
      loaded = true;
    }
  }

  try {
    const page = await context.newPage();

    for (const viewport of [desktop, portrait]) {
      const fallback = await browser.newPage({ javaScriptEnabled: false, viewport });
      await open(fallback);
      const original = await staticHome(fallback);
      const before = await frame(fallback, "#example");
      await fallback.close();
      await page.setViewportSize(viewport);
      await open(page);
      await ready(page);
      assert.deepEqual(await artwork(page), original);
      stationary(before, await frame(page), `home ${viewport.width}`);
      await page.screenshot({ path: `${prefix}-${viewport.width}.png` });
    }

    const original = await artwork(page);
    const opening = await frame(page);
    await page.touchscreen.tap(210, 212);
    await page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();
    assert.equal(
      await page.locator("#paper").evaluate((node) => getComputedStyle(node).outlineStyle),
      "none",
      "Pointer drawing left a focus border",
    );
    await page.keyboard.press("Control+z");
    await page.locator("[data-mark]").waitFor({ state: "detached" });
    await page.locator("#redo:enabled").waitFor();
    await labels(page);
    await controls(page);
    await page.locator("#swatch").tap();
    await page.locator("#red").tap();
    assert.deepEqual(await picture(page), []);
    const drawn = await edit(page);
    assert.deepEqual(await artwork(page), original);
    stationary(opening, await frame(page), "drawing");

    const fresh = await browser.newPage({ viewport: landscape, hasTouch: true });
    await open(fresh);
    await ready(fresh);
    assert.deepEqual(await picture(fresh), [], "Drawing leaked to a fresh profile");
    const reference = await frame(fresh);
    await fresh.close();
    await page.setViewportSize(landscape);
    stationary(reference, await frame(page), "rotated landscape");
    await page.screenshot({ path: `${prefix}-landscape.png` });
    await labels(page);
    await controls(page);
    stationary(reference, await frame(page), "landscape fit");
    await page.setViewportSize(portrait);
    stationary(opening, await frame(page), "rotated portrait");
    assert.deepEqual(await picture(page), drawn, "Controls edited the canvas");
    await open(page, true);
    await ready(page);
    assert.deepEqual(await picture(page), drawn, "Reload lost the stroke");
    await page.close();
    const reopened = await context.newPage();
    await open(reopened);
    await ready(reopened);
    assert.deepEqual(await picture(reopened), drawn, "Reopening lost the stroke");
    assert.deepEqual(await artwork(reopened), original);
    await reopened.addInitScript(() => {
      const open = Object.getOwnPropertyDescriptor(IDBFactory.prototype, "open");

      if (!open) {
        throw new Error("Missing IndexedDB open");
      }

      IDBFactory.prototype.open = () => {
        Object.defineProperty(IDBFactory.prototype, "open", open);
        throw new DOMException("Storage blocked", "SecurityError");
      };
    });
    await open(reopened, true);
    await reopened.locator("#retry").waitFor();
    assert.equal(await reopened.locator("#save").innerText(), "Unavailable");
    assert.ok(await reopened.locator("#loading").innerText());
    assert.equal(await reopened.locator("#controls[inert]").count(), 1);
    stationary(opening, await frame(reopened, "#example"), "storage unavailable");
    await reopened.screenshot({ path: `${prefix}-unavailable.png` });
    await reopened.locator("#retry").tap();
    await ready(reopened);
    stationary(opening, await frame(reopened), "storage retry");
    assert.deepEqual(await picture(reopened), drawn, "Storage retry lost the stroke");
    assert.deepEqual(await artwork(reopened), original);
    await retryWrite(reopened);

    if (browser.browserType().name() === "chromium") {
      const committed = await ids(reopened);
      assert.equal(committed.length, 2);
      await waitUntil(reopened, async () => {
        const registration = await navigator.serviceWorker.getRegistration();

        return registration?.active?.state === "activated";
      });
      await reopened.close();
      await context.setOffline(true);
      const offline = await context.newPage();
      const response = await offline.goto(url);
      assert.ok(response?.fromServiceWorker(), "No offline copy of the deployed homepage");
      assert.equal(
        await offline.locator('meta[name="revision"]').getAttribute("content"),
        revision,
      );
      await ready(offline);
      assert.deepEqual(await ids(offline), committed);
      await offline.touchscreen.tap(100, 250);
      await offline.locator("[data-mark]").nth(2).waitFor({ state: "attached" });
      await offline.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();
      const edited = await ids(offline);
      assert.equal(edited.length, 3);
      await context.setOffline(false);
      await open(offline, true);
      await ready(offline);
      assert.deepEqual(await ids(offline), edited);
    }

    assert.deepEqual(errors, []);
    await context.tracing.stop();
  } catch (error) {
    await context.tracing.stop({ path: `${prefix}.zip` });
    throw error;
  } finally {
    await context.close();
  }
}
