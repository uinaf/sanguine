import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "vite";
import { expect, test } from "vite-plus/test";

import { browserName } from "../../../tools/browser.ts";
import { launchBrowser } from "../../../tools/launch.ts";

const standIn = `export async function openDrawing() { throw new Error("no room here"); }`;

const built = (async () => {
  const outDir = await mkdtemp(join(tmpdir(), "card-probe-"));

  await build({
    root: import.meta.dirname,
    configFile: false,
    logLevel: "error",
    build: {
      outDir,
      rolldownOptions: {
        input: join(import.meta.dirname, "page/card.ts"),
        external: ["@sanguine.build/client/browser"],
        output: { entryFileNames: "editor.js" },
      },
    },
  });

  const script = await readFile(join(outDir, "editor.js"), "utf8");

  await rm(outDir, { recursive: true, force: true });

  return new Map([
    ["/editor.js", { contentType: "text/javascript", body: script }],
    ["/browser.js", { contentType: "text/javascript", body: standIn }],
  ]);
})();

async function openPage(
  cleanup: AsyncDisposableStack,
  path = "/",
  viewport = { width: 1000, height: 600 },
  hasTouch = false,
) {
  const files = await built;
  const browser = cleanup.use(await launchBrowser());
  const page = await browser.newPage({ viewport, hasTouch });

  await page.route("https://sanguine.build/**", (route) =>
    route.fulfill(
      files.get(new URL(route.request().url()).pathname) ?? {
        contentType: "text/html",
        body: `<!doctype html><body style="margin:0"><style>
          .card { box-sizing: border-box; width: 160px; height: 80px; padding: 8px; border: 1px solid #555; background: #1c1c1c; color: #fff; font: 14px system-ui; }
          .card[data-selected="true"] { outline: 2px dashed #fff; outline-offset: 4px; }
          .card:focus-visible { outline: 2px solid #4cf; outline-offset: 4px; }
          .card input { box-sizing: border-box; width: 100%; }
          .card input:focus-visible { outline: 2px solid #4cf; outline-offset: 2px; }
        </style><script type="importmap">{"imports":{"@sanguine.build/client/browser":"/browser.js"}}</script>
          <script type="module" src="/editor.js"></script>`,
      },
    ),
  );
  await page.goto(`https://sanguine.build${path}`);

  return { page, browser };
}

const placeOf = (page: Awaited<ReturnType<typeof openPage>>["page"], id: string) =>
  page.locator(`[data-item="${id}"]`).evaluate((node) => {
    const place = node.parentElement;

    return {
      x: Number.parseFloat(place?.style.left ?? ""),
      y: Number.parseFloat(place?.style.top ?? ""),
    };
  });

const transforms = (page: Awaited<ReturnType<typeof openPage>>["page"]) =>
  page
    .locator("[data-mark]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

const active = (page: Awaited<ReturnType<typeof openPage>>["page"]) =>
  page.evaluate(() => {
    const node = document.activeElement;

    return {
      tag: node?.tagName ?? "",
      item: node?.closest("[data-item]")?.getAttribute("data-item") ?? null,
    };
  });

test("a marquee selects two strokes and a card, and one drag moves all three together", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup);

  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();

  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);
  expect(await page.locator("[data-item='card-1'][data-selected='true']").count()).toBe(1);
  expect(await transforms(page)).toEqual(["translate(0 0)", "translate(0 0)"]);

  await page.mouse.move(570, 270);
  await page.mouse.down();
  await page.mouse.move(610, 290, { steps: 5 });
  await page.mouse.up();

  await expect.poll(() => placeOf(page, "card-1")).toEqual({ x: 90, y: -80 });
  expect(await transforms(page)).toEqual(["translate(40 20)", "translate(40 20)"]);

  await page.keyboard.press("ArrowRight");
  await expect.poll(() => placeOf(page, "card-1")).toEqual({ x: 91, y: -80 });
  expect(await transforms(page)).toEqual(["translate(41 20)", "translate(41 20)"]);
});

test("typing, selecting text with the mouse and arrow keys inside the input never moves or deletes the card", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup);
  const card = page.locator('[data-item="card-1"]');
  const input = card.locator("input");

  await page.mouse.click(570, 270);
  expect(await page.locator("[data-item='card-1'][data-selected='true']").count()).toBe(1);
  await input.click();
  await page.keyboard.type("Z");
  expect(await input.inputValue()).toContain("Z");

  const box = await input.boundingBox();

  if (box === null) {
    throw new Error("The input has no box");
  }

  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");

  expect(await active(page)).toEqual({ tag: "INPUT", item: "card-1" });
  expect(await input.inputValue()).not.toBe("Card oneZ");
  expect(await placeOf(page, "card-1")).toEqual({ x: 50, y: -100 });
  expect(await card.count()).toBe(1);
  expect(await page.evaluate(() => window.removed)).toEqual([]);
});

test("Delete with a card selected and no input focused asks the app to remove it", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup);

  await page.mouse.click(570, 270);
  expect(await page.locator("[data-item='card-1'][data-selected='true']").count()).toBe(1);
  expect(await active(page)).toEqual({ tag: "DIV", item: "card-1" });

  await page.keyboard.press("Delete");
  await expect.poll(() => page.locator('[data-item="card-1"]').count()).toBe(0);
  expect(await page.evaluate(() => window.removed)).toEqual(["card-1"]);
  expect(await page.locator("[data-mark]").count()).toBe(2);
});

test("Tab reaches the card and its input, and focus is visible", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup);

  await page.locator("svg.sanguine-paper").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");

  expect(await active(page)).toEqual({ tag: "DIV", item: "card-1" });
  expect(
    await page
      .locator('[data-item="card-1"]')
      .evaluate((node) => getComputedStyle(node).outlineStyle),
  ).not.toBe("none");

  await page.keyboard.press("Tab");
  expect(await active(page)).toEqual({ tag: "INPUT", item: "card-1" });
  expect(
    await page
      .locator('[data-item="card-1"] input')
      .evaluate((node) => getComputedStyle(node).outlineStyle),
  ).not.toBe("none");
});

test("at 200% zoom and after panning, a drag moves the card by the right distance in canvas units", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup);

  await page.locator("svg.sanguine-paper").evaluate((svg) => {
    svg.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -500 * Math.log(2),
        clientX: 500,
        clientY: 300,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect
    .poll(() => page.getByRole("button", { name: /Fit the drawing, now 200%/u }).count())
    .toBe(1);

  await page.getByRole("button", { name: "Hand" }).click();
  await page.mouse.move(250, 400);
  await page.mouse.down();
  await page.mouse.move(150, 350, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Select" }).click();

  const scale = await page
    .locator("svg.sanguine-paper")
    .evaluate((svg: SVGSVGElement) => svg.clientWidth / svg.viewBox.baseVal.width);

  expect(scale).toBeCloseTo(2);
  const box = await page.locator('[data-item="card-1"]').boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const start = await placeOf(page, "card-1");
  const from = { x: box.x + box.width * 0.2, y: box.y + box.height * 0.8 };
  const screen = { x: 60, y: -30 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + screen.x, from.y + screen.y, { steps: 5 });
  await page.mouse.up();

  const end = await placeOf(page, "card-1");

  expect(end.x - start.x).toBeCloseTo(screen.x / scale);
  expect(end.y - start.y).toBeCloseTo(screen.y / scale);
});

test("touch drags a card in a 390px page", async (context) => {
  if (browserName() !== "chromium") {
    context.skip();
  }

  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup, "/", { width: 390, height: 844 }, true);

  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);

  const scale = await page
    .locator("svg.sanguine-paper")
    .evaluate((svg: SVGSVGElement) => svg.clientWidth / svg.viewBox.baseVal.width);

  const box = await page.locator('[data-item="card-1"]').boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const start = await placeOf(page, "card-1");
  const from = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.8 };
  const screen = { x: 30, y: 20 };
  const session = await page.context().newCDPSession(page);

  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: from.x, y: from.y, id: 0 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: from.x + screen.x, y: from.y + screen.y, id: 0 }],
  });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  await expect
    .poll(async () => {
      const end = await placeOf(page, "card-1");

      return {
        x: Math.round((end.x - start.x) * 10) / 10,
        y: Math.round((end.y - start.y) * 10) / 10,
      };
    })
    .toEqual({
      x: Math.round((screen.x / scale) * 10) / 10,
      y: Math.round((screen.y / scale) * 10) / 10,
    });
});

test("a drag of one card with 200 cards and 200 strokes counts card renders", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openPage(cleanup, "/many");

  await expect.poll(() => page.locator("[data-item]").count()).toBe(200);
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(200);

  const before = await page.evaluate(() => window.cardRenders);
  const box = await page.locator('[data-item="card-0"]').boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2 + 30, box.y + box.height * 0.8 + 20, {
    steps: 10,
  });
  const during = (await page.evaluate(() => window.cardRenders)) - before;
  await page.mouse.up();
  await expect.poll(() => placeOf(page, "card-0")).toEqual({ x: 30, y: 20 });
  const after = (await page.evaluate(() => window.cardRenders)) - before;

  expect(during).toBe(0);
  expect(after).toBe(200);
});
