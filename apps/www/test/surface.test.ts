import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../../tools/launch.ts";
import type { Mark, surface } from "../src/drawing/surface.ts";

declare global {
  interface Window {
    surface: typeof surface;
    drawing: ReturnType<typeof surface>;
    marks: Array<Mark>;
    edits: Array<[string | null, string]>;
  }
}

async function openSurface(browser: Awaited<ReturnType<typeof launchBrowser>>) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch: true });
  await page.route("https://sanguine.build/**", async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<body style="margin:0"><svg style="width:100vw;height:100vh;display:block"></svg><button style="position:fixed;top:0">Next</button>
          <script type="importmap">{"imports":{"valibot":"/valibot"}}</script>
          <script type="module">import {surface} from "/surface.ts"; window.surface = surface;</script>`,
      });

      return;
    }

    if (path === "/valibot") {
      await route.fulfill({
        contentType: "text/javascript",
        path: new URL(import.meta.resolve("valibot")).pathname,
      });

      return;
    }

    const file = new URL(`../src/drawing${path}`, import.meta.url);
    await route.fulfill({
      contentType: "text/javascript",
      body: stripTypeScriptTypes(await readFile(file, "utf8")),
    });
  });
  await page.goto("https://sanguine.build/");

  return page;
}

test("agent fit depends on displacement from the opening view, even after resize", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const svg = page.locator("svg");
    await svg.evaluate((node: SVGSVGElement) => {
      window.drawing = window.surface(
        node,
        {
          save() {},
          select() {},
          zoom(percent) {
            node.dataset["zoom"] = String(percent);
          },
        },
        new DOMMatrix([0.84, 0, 0, 0.84, 500, 275]),
      );
      window.drawing.tool("hand");
    });
    const moved = () => page.evaluate(() => window.drawing.moved());
    const width = () => svg.evaluate((node: SVGSVGElement) => node.viewBox.baseVal.width);
    expect(await svg.getAttribute("data-zoom")).toBe("84");
    await page.touchscreen.tap(325, 211);
    expect(await moved()).toBe(false);
    await page.mouse.move(325, 211);
    await page.mouse.down();
    await page.mouse.move(420, 230);
    expect(await moved()).toBe(true);
    await page.mouse.move(325, 211);
    await page.mouse.up();
    expect(await moved()).toBe(false);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(width).toBeCloseTo(860 / 0.84);
    expect(await moved()).toBe(false);
    await page.evaluate(() => window.drawing.zoom(1.7));
    expect(await moved()).toBe(true);
    await page.evaluate(() => window.drawing.zoom(1 / 1.7));
    expect(await moved()).toBe(false);
    await page.evaluate(() => window.drawing.fit());
    expect(await svg.getAttribute("data-zoom")).toBe("100");
    expect(await width()).toBeCloseTo(860);
    expect(await moved()).toBe(false);
    await page.mouse.move(120, 220);
    await page.mouse.down();
    await page.mouse.move(160, 250);
    await page.mouse.up();
    await page.setViewportSize({ width: 1000, height: 600 });
    await expect.poll(width).toBeCloseTo(1000);
    expect(await moved()).toBe(true);
    await page.evaluate(() => window.drawing.fit());
    expect(await svg.getAttribute("viewBox")).toBe("-500 -300 1000 600");
    expect(await moved()).toBe(false);
  } finally {
    await browser.close();
  }
});

test("draw, select and edit the same stroke across renders and viewport changes", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    await page.evaluate(() => {
      const svg = document.querySelector("svg");

      if (!svg) {
        throw new Error("Missing drawing");
      }

      window.edits = [];
      window.marks = [];
      window.drawing = window.surface(svg, {
        save(id, ink) {
          window.edits.push([id, ink]);
          const mark = window.marks.find((item) => item.id === id);

          if (mark) {
            mark.ink = ink;
          } else {
            window.marks.push({ id: String(window.marks.length), writer: "You", ink });
          }

          window.drawing.render(window.marks);
        },
        select(id) {
          svg.dataset["selected"] = id ?? "";
        },
        zoom(percent) {
          svg.dataset["zoom"] = String(percent);
        },
      });
      window.drawing.tool("pen");
    });
    const svg = page.locator("svg");
    const strokes = page.locator("g[data-mark] > path[data-ink]");
    const edits = () => page.evaluate(() => window.edits);
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(600, 300, { steps: 12 });
    expect(await edits()).toEqual([]);
    await page.mouse.up();
    expect(await edits()).toHaveLength(1);
    expect(await strokes.getAttribute("stroke")).toBe("#f8f8f8");
    expect(await strokes.evaluate((node: SVGPathElement) => node.getTotalLength())).toBeCloseTo(
      200,
    );
    await page.evaluate(() => window.drawing.tool("select"));
    await page.mouse.click(500, 307);
    expect(await svg.getAttribute("data-selected")).toBe("0");
    expect(await edits()).toHaveLength(1);
    await page.mouse.down();
    await page.mouse.move(530, 327);
    expect(await edits()).toHaveLength(1);
    await page.mouse.up();
    const first = page.locator('[data-mark="0"]');
    expect(await first.getAttribute("transform")).toBe("translate(30 20)");
    await page.keyboard.press("ArrowRight");
    expect(await first.getAttribute("transform")).toBe("translate(31 20)");
    await page.keyboard.press("Escape");
    expect(await svg.getAttribute("data-selected")).toBe("");
    await page.evaluate(() => {
      window.drawing.color("red");
      window.drawing.tool("pen");
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.touchscreen.tap(195, 422);
    expect(await strokes.last().getAttribute("stroke")).toBe("#dc1f3a");
    expect(
      await strokes.last().evaluate((node: SVGPathElement) => node.getPointAtLength(0).x),
    ).toBeCloseTo(0);
    await page.evaluate(() => window.drawing.tool("select"));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    expect(await svg.getAttribute("data-selected")).toBe("0");
    await page.keyboard.press("Delete");
    expect((await edits()).at(-1)).toEqual(["0", ""]);
    expect(await strokes.count()).toBe(1);
    await page.mouse.move(195, 422);
    await page.mouse.wheel(0, -120);
    await expect.poll(async () => Number(await svg.getAttribute("data-zoom"))).toBeGreaterThan(100);
    await page.evaluate(() => window.drawing.fit());
    expect(await svg.getAttribute("data-zoom")).toBe("100");
    await page.evaluate(() => window.drawing.tool("eraser"));
    await page.touchscreen.tap(195, 422);
    expect((await edits()).at(-1)).toEqual(["1", ""]);
    expect(await strokes.count()).toBe(0);

    const bounds = () =>
      strokes.last().evaluate((node: SVGPathElement) => {
        const box = node.getBBox();
        const matrix = node.getScreenCTM();

        if (!matrix) {
          throw new Error("Detached stroke");
        }

        return {
          width: box.width * matrix.a,
          height: box.height * matrix.d,
          x: box.x * matrix.a + matrix.e,
        };
      });

    for (const tool of ["arrow", "box", "ellipse"] as const) {
      await page.evaluate((next) => window.drawing.tool(next), tool);
      await page.mouse.move(100, 200);
      await page.mouse.down();
      await page.mouse.move(300, 350);
      await page.mouse.up();
      const box = await bounds();
      expect(box.width).toBeCloseTo(200, 0);
      expect(box.height).toBeCloseTo(150, 0);
    }

    expect(await strokes.count()).toBe(3);
    await page.evaluate(() => {
      const bad = {
        id: "bad",
        writer: "Agent",
        ink: JSON.stringify({ d: "M0 0Q1", x: 0, y: 0, color: "white", width: 3 }),
      };

      window.drawing.render([...window.marks, bad, { ...bad, id: "json", ink: "{" }]);
      window.drawing.tool("hand");
    });
    expect(await strokes.count()).toBe(3);
    const count = (await edits()).length;
    await page.mouse.down();
    await page.mouse.move(320, 350);
    await page.mouse.up();
    expect((await bounds()).x).toBeCloseTo(120, 0);
    await page.evaluate(() => window.drawing.tool("pen"));
    await page.mouse.down();
    await page.mouse.move(250, 300);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await edits()).toHaveLength(count);

    if (browser.browserType().name() === "chromium") {
      const session = await page.context().newCDPSession(page);
      await session.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: 150, y: 400 },
          { x: 250, y: 400 },
        ],
      });
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          { x: 100, y: 400 },
          { x: 300, y: 400 },
        ],
      });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect(await svg.getAttribute("data-zoom")).toBe("200");
      expect(await edits()).toHaveLength(count);
    }

    await page.evaluate(() => window.drawing.fit());
    await svg.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("ArrowDown");
    expect(await edits()).toHaveLength(count);
    await page.keyboard.press("Enter");
    expect(await edits()).toHaveLength(count + 1);
    expect(
      await strokes.last().evaluate((node: SVGPathElement) => node.getBBox().width),
    ).toBeCloseTo(40);
    expect(await svg.evaluate((node: SVGSVGElement) => node.viewBox.baseVal.width)).toBeCloseTo(
      860,
    );
    await page.evaluate(() => window.drawing.tool("box"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    expect(await edits()).toHaveLength(count + 1);
    await page.keyboard.press("Tab");
    expect(await page.locator("button:focus").count()).toBe(1);
    await page.evaluate(() => window.drawing.tool("select"));
    await svg.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    expect((await edits()).at(-1)?.[0]).toBe("2");
    expect(await page.locator("g:focus").getAttribute("aria-label")).toMatch(/1.*You/u);
    await page.keyboard.press("Tab");
    expect(await page.locator("g:focus").getAttribute("aria-label")).toMatch(/2.*You/u);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    expect(await page.locator("button:focus").count()).toBe(1);
    await page.evaluate(() =>
      window.drawing.render(
        ["lower", "upper"].map((id, i) => ({
          id,
          writer: "Agent",
          ink: JSON.stringify({ d: "M-60 0H60", x: 0, y: i * 16, width: 4, color: "white" }),
        })),
      ),
    );
    await page.mouse.click(195, 422);
    expect(await svg.getAttribute("data-selected")).toBe("lower");
  } finally {
    await browser.close();
  }
});
