import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../../tools/launch.ts";
import { heart, wings } from "../src/art.ts";
import type { Mark, surface } from "@sanguine.build/client/editor";

declare global {
  interface Window {
    surface: typeof surface;
    drawing: ReturnType<typeof surface>;
    marks: Array<Mark>;
    edits: Array<[string | null, string]>;
  }
}

async function openSurface(
  browser: Awaited<ReturnType<typeof launchBrowser>>,
  initial?: Array<number>,
) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch: true });
  await page.route("https://sanguine.build/**", async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<body style="margin:0"><svg style="width:100vw;height:100vh;display:block"></svg><button style="position:fixed;top:0">Next</button>
          <script type="importmap">{"imports":{"valibot":"/valibot"}}</script>
          <script type="module">import {surface} from "/editor.ts"; window.surface = surface;</script>`,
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

    const file = new URL(`.${path}`, import.meta.resolve("@sanguine.build/client/editor"));
    await route.fulfill({
      contentType: "text/javascript",
      body: stripTypeScriptTypes(await readFile(file, "utf8")),
    });
  });
  await page.goto("https://sanguine.build/");

  await page.evaluate((matrix) => {
    const svg = document.querySelector("svg");

    if (!svg) {
      throw new Error("Missing drawing");
    }

    window.edits = [];
    window.marks = [];
    window.drawing = window.surface(
      svg,
      {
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
      },
      matrix && new DOMMatrix(matrix),
    );
    window.drawing.tool("pen");
  }, initial);

  return page;
}

test("agent fit depends on displacement from the opening view, even after resize", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser, [0.84, 0, 0, 0.84, 500, 275]);
    const svg = page.locator("svg");
    await page.evaluate(() => window.drawing.tool("hand"));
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

test("static heart and wings stay outside edits while private feathers remain editable", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const svg = page.locator("svg");
    const edits = () => page.evaluate(() => window.edits);

    await svg.evaluate(
      (node: SVGSVGElement, art) => {
        const origin = document.createElementNS("http://www.w3.org/2000/svg", "g");
        origin.id = "origin";
        origin.setAttribute("pointer-events", "none");
        origin.setAttribute("aria-hidden", "true");
        origin.setAttribute("fill", "none");

        for (const { d, color, width } of art) {
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", d);
          path.setAttribute("stroke", color);
          path.setAttribute("stroke-width", String(width));
          origin.append(path);
        }

        node.prepend(origin);
        window.drawing.tool("eraser");
      },
      [...heart, ...wings],
    );
    const origin = page.locator("#origin");
    const snapshot = await origin.evaluate((node) => node.outerHTML);
    expect(await origin.locator("path").count()).toBe(60);

    for (const [x, y] of [
      [451, 239],
      [123, 139],
      [877, 139],
    ] as const) {
      expect(
        await origin.evaluate(
          (group: SVGGElement, point) => {
            const local = new DOMPoint(point.x, point.y).matrixTransform(
              group.getScreenCTM()!.inverse(),
            );

            return [...group.querySelectorAll("path")].some((path) => path.isPointInStroke(local));
          },
          { x, y },
        ),
      ).toBe(true);
      await page.mouse.click(x, y);
    }

    await page.evaluate(() => window.drawing.tool("select"));
    await page.mouse.move(451, 239);
    await page.mouse.down();
    await page.mouse.move(460, 241);
    await page.mouse.up();
    await page.keyboard.press("Delete");
    expect(await edits()).toEqual([]);
    expect(await svg.getAttribute("data-selected")).toBeNull();

    await page.evaluate(() => {
      window.drawing.zoom(2);
      window.drawing.tool("hand");
    });
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(600, 360);
    await page.mouse.up();
    expect(await svg.getAttribute("viewBox")).toBe("-300 -180 500 300");
    await page.evaluate(() => window.drawing.tool("pen"));
    await page.mouse.move(400, 160);
    await page.mouse.down();
    await page.mouse.move(500, 200);
    await page.mouse.up();
    const stroke = page.locator("[data-ink]");
    expect(
      await stroke.evaluate((path: SVGPathElement) =>
        [0, path.getTotalLength()].map((distance) => {
          const { x, y } = path.getPointAtLength(distance);

          return [x, y];
        }),
      ),
    ).toEqual([
      [-100, -100],
      [-50, -80],
    ]);
    await page.evaluate(() => {
      window.drawing.zoom(0.5);
      window.drawing.tool("eraser");
    });
    expect(await svg.getAttribute("viewBox")).toBe("-550 -330 1000 600");
    await page.mouse.click(475, 240);
    expect(await stroke.count()).toBe(0);
    expect((await edits()).at(-1)).toEqual(["0", ""]);
    await page.mouse.click(501, 269);
    expect(await edits()).toHaveLength(2);
    expect(await origin.evaluate((node) => node.outerHTML)).toBe(snapshot);

    await page.evaluate((ink) => {
      window.marks = [{ id: "copy", writer: "Setup", ink }];
      window.drawing.render(window.marks);
    }, JSON.stringify(heart[0]));
    await page.mouse.click(501, 269);
    expect((await edits()).at(-1)).toEqual(["copy", ""]);
    expect(await origin.evaluate((node) => node.outerHTML)).toBe(snapshot);

    await page.evaluate((feathers) => {
      document.querySelector("#origin")?.remove();
      window.marks = feathers.map((ink, i) => ({
        id: String(i),
        writer: "Planner",
        ink: JSON.stringify(ink),
      }));
      window.drawing.render(window.marks);
      window.drawing.tool("select");
    }, wings);
    expect(await stroke.count()).toBe(40);
    await svg.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Shift+ArrowRight");
    expect(await page.locator('[data-mark="0"]').getAttribute("transform")).toBe("translate(10 0)");
    const [id, ink] = (await edits()).at(-1)!;
    expect(id).toBe("0");
    expect(JSON.parse(ink)).toEqual({ ...wings[0], x: 10 });
  } finally {
    await browser.close();
  }
});

test("erasing an early stroke keeps later strokes in place and in keyboard order", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    await page.evaluate(() => window.drawing.tool("select"));

    for (const count of [100, 1000, 10_000]) {
      const result = await page.evaluate((size) => {
        const svg = document.querySelector("svg")!;

        const marks = Array.from({ length: size }, (_, i) => ({
          id: String(i),
          writer: "You",
          ink: JSON.stringify({
            d: `M${(i % 100) * 10 - 499} ${Math.floor(i / 100) * 6 - 298}l5 2`,
            x: 0,
            y: 0,
            width: 2,
            color: "white",
          }),
        }));

        window.drawing.render(marks);
        svg.querySelector<SVGGElement>('[data-mark="2"]')?.focus();
        const observer = new MutationObserver(() => {});
        observer.observe(svg, { subtree: true, childList: true, attributes: true });

        function measure() {
          window.drawing.render(marks);
          const changes = observer.takeRecords();

          return {
            children: changes.filter((c) => c.type === "childList").length,
            labels: changes.filter((c) => c.attributeName === "aria-label").length,
            paths: changes.filter((c) => c.attributeName === "d").length,
          };
        }

        const idle = measure();
        marks[size / 2]!.ink = JSON.stringify({
          d: "M-25 -40l5 2",
          x: 0,
          y: 0,
          width: 2,
          color: "red",
        });
        const edit = measure();
        marks[0]!.ink = "";
        const erase = measure();
        const rest = Array.from(svg.querySelectorAll("[data-mark]"));

        const ordered = rest.every(
          (node, i) =>
            node.getAttribute("data-mark") === String(i + 1) &&
            node.getAttribute("aria-label") ===
              `Stroke ${i + 1}, ${i + 1 === size / 2 ? "red" : "white"}, by You`,
        );

        marks.splice(0, 2);
        const omit = measure();
        observer.disconnect();

        return { idle, edit, erase, omit, ordered, length: rest.length };
      }, count);

      expect(result).toEqual({
        idle: { children: 0, labels: 0, paths: 0 },
        edit: { children: 0, labels: 1, paths: 2 },
        erase: { children: 1, labels: count - 1, paths: 0 },
        omit: { children: 1, labels: count - 2, paths: 0 },
        ordered: true,
        length: count - 1,
      });
      expect(await page.locator("g:focus").getAttribute("data-mark")).toBe("2");
      await page.keyboard.press("Tab");
      expect(await page.locator("g:focus").getAttribute("data-mark")).toBe("3");
    }
  } finally {
    await browser.close();
  }
});

test("draw, select and edit the same stroke across renders and viewport changes", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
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
