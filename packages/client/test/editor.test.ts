import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "vite-plus/test";
import { browserName } from "../../../tools/browser.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import {
  decode,
  stroke,
  type Mark,
  type Presence,
  type surface,
} from "@sanguine.build/client/editor";

const entry = import.meta.resolve("@sanguine.build/client/editor");

declare global {
  interface Window {
    surface: typeof surface;
    drawing: ReturnType<typeof surface>;
    marks: Array<Mark>;
    edits: Array<[string | null, string]>;
    told: Array<Presence | null | "save">;
    afterSave: (() => void) | undefined;
    afterSelect: (() => void) | undefined;
    afterAdd: (() => void) | undefined;
    copied: Array<ReadonlyArray<string>>;
    kept: Array<boolean>;
    groups: Array<ReadonlyArray<Pick<Mark, "id" | "ink">>>;
  }
}

async function openSurface(
  browser: Awaited<ReturnType<typeof launchBrowser>>,
  initial?: Array<number>,
  deviceScaleFactor = 1,
) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 600 },
    hasTouch: true,
    deviceScaleFactor,
  });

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

    const file = new URL(`.${path}`, entry);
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
    window.told = [];
    window.marks = [];
    window.drawing = window.surface(
      svg,
      {
        save(id, ink) {
          window.edits.push([id, ink]);
          window.told.push("save");
          const mark = window.marks.find((item) => item.id === id);

          if (mark) {
            mark.ink = ink;
          } else {
            window.marks.push({ id: String(window.marks.length), writer: "You", ink });
          }

          window.drawing.render(window.marks);
          window.afterSave?.();
        },
        select(id) {
          svg.dataset["selected"] = id ?? "";
        },
        zoom(percent) {
          svg.dataset["zoom"] = String(percent);
        },
        presence(presence) {
          window.told.push(presence);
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

test("adding a stroke leaves the browser out of the search through the earlier strokes", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const result = await page.evaluate(() => {
      const ink = JSON.stringify({ d: "M1 1L5 5", x: 0, y: 0, width: 2, color: "white" });

      const marks = Array.from({ length: 1000 }, (_, i) => ({
        id: String(i),
        writer: "Ann",
        ink: i % 10 === 0 ? "" : ink,
      }));

      window.drawing.render(marks);
      let reads = 0;

      for (const group of document.querySelectorAll("[data-mark]")) {
        Object.defineProperty(group, "nextElementSibling", {
          get() {
            reads++;

            return group.nextSibling;
          },
        });
      }

      window.drawing.render(marks);
      const quiet = reads;

      marks.push({ id: "last", writer: "Ben", ink });
      window.drawing.render(marks);

      return {
        quiet,
        append: reads - quiet,
        last: document.querySelector('[data-mark="last"]')?.getAttribute("aria-label"),
      };
    });

    expect(result.last).toBe("Stroke 901, white, by Ben");
    expect(result.quiet).toBe(0);
    expect(result.append).toBeLessThanOrEqual(1);
  } finally {
    await browser.close();
  }
});

test("a caller can reuse its marks while it edits, reorders, erases and restores them", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const result = await page.evaluate(() => {
      const ink = JSON.stringify({ d: "M1 1L5 5", x: 0, y: 0, width: 2, color: "white" });
      const a = { id: "a", writer: "Ann", ink };
      const b = { ...a, id: "b" };
      const c = { ...a, id: "c" };
      const marks = [a, b, c];

      const show = () => {
        window.drawing.render(marks);

        return Array.from(document.querySelectorAll("[data-mark]"), (node) => [
          node.getAttribute("data-mark"),
          node.getAttribute("aria-label"),
          node.querySelector("[data-ink]")?.getAttribute("d"),
        ]);
      };

      window.drawing.tool("select");
      show();
      const selected = document.querySelector<SVGGElement>('[data-mark="b"]')!;
      selected.focus();
      selected.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      b.writer = "Ben";
      c.ink = "";
      const erased = show();
      c.ink = ink.replace("white", "red");
      b.ink = ink.replace("5 5", "6 6");
      marks.splice(1, 2, c, b);
      const reordered = show();
      a.ink = "{";
      const hidden = show();
      const kept = selected === document.activeElement && selected.getAttribute("aria-pressed");
      a.ink = ink;
      marks.length = 2;
      const shortened = show();

      return { erased, reordered, hidden, kept, shortened };
    });

    const first = ["a", "Stroke 1, white, by Ann", "M1 1L5 5"];
    const red = ["c", "Stroke 2, red, by Ann", "M1 1L5 5"];
    expect(result.erased).toEqual([first, ["b", "Stroke 2, white, by Ben", "M1 1L5 5"]]);
    expect(result.reordered).toEqual([first, red, ["b", "Stroke 3, white, by Ben", "M1 1L6 6"]]);
    expect(result.hidden).toEqual([
      ["c", "Stroke 1, red, by Ann", "M1 1L5 5"],
      ["b", "Stroke 2, white, by Ben", "M1 1L6 6"],
    ]);
    expect(result.kept).toBe("true");
    expect(result.shortened).toEqual([first, red]);
    expect(await page.locator("[aria-pressed=true]").count()).toBe(0);
    expect(await page.locator("svg:focus").count()).toBe(1);
  } finally {
    await browser.close();
  }
});

test("focus follows reordered strokes in a shadow root and respects a caller moving it", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const result = await page.evaluate(() => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "closed" });
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      root.append(svg);
      const button = document.querySelector("button")!;
      let moveFocus = false;

      const drawing = window.surface(svg, {
        save() {},
        zoom() {},
        select(id) {
          if (moveFocus && id === null) {
            button.focus();
          }
        },
      });

      const ink = JSON.stringify({ d: "M1 1L5 5", x: 0, y: 0, width: 2, color: "white" });
      const a = { id: "a", writer: "Ann", ink };
      const b = { ...a, id: "b" };
      drawing.render([a, b]);
      const mark = svg.querySelector<SVGGElement>('[data-mark="b"]')!;
      mark.focus();
      const before = root.activeElement === mark;
      drawing.render([b, a]);
      const after = root.activeElement === mark;
      mark.focus();
      drawing.render([a]);
      const removed = root.activeElement === svg;
      moveFocus = true;
      const other = svg.querySelector<SVGGElement>('[data-mark="a"]')!;
      other.focus();
      other.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      drawing.render([]);
      const transferred = document.activeElement === button;
      drawing.dispose();

      return { before, after, removed, transferred };
    });

    expect(result).toEqual({ before: true, after: true, removed: true, transferred: true });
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

const lineY = (page: Awaited<ReturnType<typeof openSurface>>) =>
  page
    .locator("[data-ink]")
    .first()
    .evaluate(
      (path: SVGPathElement) => path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!).y,
    );

test("after zooming out a press beside a moved stroke can select, drag and erase it", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const svg = page.locator("svg");
    const line = { d: "M-60 0H60", x: 160, y: 40, width: 4, color: "white" };
    await page.evaluate((ink) => {
      window.drawing.tool("select");
      window.marks = [{ id: "line", writer: "Ann", ink }];
      window.drawing.render(window.marks);
    }, JSON.stringify(line));

    expect(await lineY(page)).toBeCloseTo(340);
    await page.evaluate(() => window.drawing.zoom(0.5));
    expect(await lineY(page)).toBeCloseTo(320);
    await page.mouse.click(580, 334);
    expect(await svg.getAttribute("data-selected")).not.toBe("line");
    await page.mouse.move(580, 310);
    await page.mouse.down();
    expect(await svg.getAttribute("data-selected")).toBe("line");
    await page.mouse.move(610, 330);
    await page.mouse.up();

    const edits = () => page.evaluate(() => window.edits.splice(0));
    expect(await edits()).toEqual([["line", JSON.stringify({ ...line, x: 220, y: 80 })]]);
    expect(await lineY(page)).toBeCloseTo(340);
    await page.evaluate(() => {
      window.drawing.tool("eraser");
      window.drawing.zoom(0.5);
    });
    await page.mouse.click(555, 306);
    expect(await edits()).toEqual([]);
    await page.mouse.click(555, 330);
    expect(await edits()).toEqual([["line", ""]]);
  } finally {
    await browser.close();
  }
});

test("when the browser misses the wide path, a press finds visible ink then the top stroke in reach", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const selected = () => page.locator("svg").getAttribute("data-selected");

    await page.addStyleTag({
      content: "[data-mark] path:not([data-ink]) { pointer-events: none }",
    });
    await page.evaluate(() => {
      window.drawing.tool("select");
      window.marks = ["below", "above"].map((id, index) => ({
        id,
        writer: "Ann",
        ink: JSON.stringify({ d: "M-80 0H80", x: 0, y: index * 16, width: 4, color: "white" }),
      }));
      window.drawing.render(window.marks);
    });
    expect(await lineY(page)).toBeCloseTo(300);
    await page.evaluate(() => window.drawing.zoom(0.5));
    await page.mouse.click(500, 300);
    expect(await selected()).toBe("below");
    expect(await page.evaluate(() => document.elementFromPoint(500, 298)?.tagName)).toBe("svg");
    await page.mouse.click(500, 298);
    expect(await selected()).toBe("above");
    await page.evaluate(() => window.drawing.render(window.marks.reverse()));
    await page.mouse.click(500, 298);
    expect(await selected()).toBe("below");
    await page.mouse.click(552, 310);
    expect(await selected()).not.toBe("above");

    await page.evaluate(() => {
      const mark = window.marks[0]!;
      mark.ink = JSON.stringify({ d: "M80 0H240", x: 0, y: 16, width: 4, color: "white" });
      window.drawing.render(window.marks);
    });
    await page.mouse.click(600, 318);
    expect(await selected()).toBe("above");
    await page.mouse.click(500, 318);
    expect(await selected()).not.toBe("above");
  } finally {
    await browser.close();
  }
});

test("in a shadow root, ink under the pointer wins over the wide path of a higher stroke", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    await page.evaluate(() => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.append(document.querySelector("svg")!);
      window.drawing.tool("select");
      window.marks = ["below", "above"].map((id, index) => ({
        id,
        writer: "Ann",
        ink: JSON.stringify({ d: "M-80 0H80", x: 0, y: index * 8, width: 4, color: "white" }),
      }));
      window.drawing.render(window.marks);
    });
    expect(await lineY(page)).toBeCloseTo(300);
    await page.mouse.click(500, 300);
    expect(await page.locator("svg").getAttribute("data-selected")).toBe("below");
    await page.evaluate(() => window.drawing.tool("eraser"));
    await page.mouse.click(500, 300);
    expect(await page.evaluate(() => window.edits)).toEqual([["below", ""]]);
  } finally {
    await browser.close();
  }
});

test("a server can load the entry without a browser", () => {
  expect("document" in globalThis).toBe(false);
  expect(stroke("box", { x: 1, y: 2 })({ x: 5, y: 9 })).toBe("M1 2H5V9H1Z");
});

test("presence follows the person in the coordinates of the drawing, and ends after the save", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const svg = page.locator("svg");

    const told = () => page.evaluate(() => window.told.splice(0));

    const white = { tool: "pen", color: "white" };
    expect(await told()).toEqual([]);

    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(450, 320);
    await page.mouse.up();
    expect(await told()).toEqual([
      { ...white, at: { x: -100, y: 0 }, drawing: false },
      { ...white, at: { x: -100, y: 0 }, drawing: true },
      { ...white, at: { x: -50, y: 20 }, drawing: true },
      "save",
      { ...white, at: { x: -50, y: 20 }, drawing: false },
    ]);

    await page.evaluate(() => {
      window.drawing.zoom(2);
      window.drawing.tool("hand");
    });
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await told();
    await page.mouse.move(600, 360);
    await page.mouse.up();
    expect(await svg.getAttribute("viewBox")).toBe("-300 -180 500 300");
    const held = { tool: "hand", color: "white", at: { x: 0, y: 0 }, drawing: false };
    expect(await told()).toEqual([held, held]);

    await page.evaluate(() => window.drawing.tool("arrow"));
    await page.mouse.move(400, 160);
    await page.mouse.down();
    await told();
    await page.evaluate(() => window.drawing.color("red"));
    const arrow = { tool: "arrow", at: { x: -100, y: -100 } };
    expect(await told()).toEqual([{ ...arrow, color: "white", drawing: true }]);
    await page.keyboard.press("Escape");
    expect(await told()).toEqual([{ ...arrow, color: "red", drawing: false }]);
    await page.mouse.up();
    expect(await told()).toEqual([{ ...arrow, color: "red", drawing: false }]);

    await page.mouse.move(100, 10);
    await page.locator("button").hover();
    expect((await told()).at(-1)).toBeNull();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await told()).toEqual([]);

    await page.mouse.move(400, 160);
    await told();
    await page.evaluate(() => window.drawing.dispose());
    await page.mouse.move(500, 200);
    expect(await told()).toEqual([null]);
  } finally {
    await browser.close();
  }
});

test("presence tells of a stroke from the keyboard, and of no pinch", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const told = () => page.evaluate(() => window.told.splice(0));
    const pen = { tool: "pen", color: "white" };
    await page.locator("svg").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await page.mouse.move(700, 500);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    expect(await told()).toEqual([
      { ...pen, at: { x: 0, y: 0 }, drawing: true },
      { ...pen, at: { x: 4, y: 0 }, drawing: true },
      "save",
      { ...pen, at: { x: 4, y: 0 }, drawing: false },
      null,
    ]);

    await page.touchscreen.tap(500, 300);
    const tapped = await told();
    expect(tapped).toContainEqual({ ...pen, at: { x: 0, y: 0 }, drawing: true });
    expect(tapped.at(-1)).toBeNull();

    if (browser.browserType().name() === "chromium") {
      const session = await page.context().newCDPSession(page);

      const touch = (type: "touchStart" | "touchMove" | "touchEnd", xs: Array<number>) =>
        session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: xs.map((x, id) => ({ x, y: 300, id })),
        });

      await touch("touchStart", [400]);
      expect((await told()).at(-1)).toEqual({ ...pen, at: { x: -100, y: 0 }, drawing: true });
      await touch("touchStart", [400, 600]);
      await touch("touchMove", [300, 700]);
      expect(await told()).toEqual([null]);
      await touch("touchEnd", []);
      expect((await told()).filter((each) => each !== null)).toEqual([]);
    }
  } finally {
    await browser.close();
  }
});

test("decode says that it needs a browser instead of calling good ink bad", () => {
  const ink = JSON.stringify({ d: "M0 0L5 5", x: 0, y: 0, width: 4, color: "red" });

  expect(() => decode(ink)).toThrow("decode works only in a browser page");
});

for (const [name, end] of [
  ["dispose()", () => window.drawing.dispose()],
  ['tool("select")', () => window.drawing.tool("select")],
] as const) {
  test(`${name} inside the save of a keyboard stroke leaves no cursor behind`, async () => {
    const browser = await launchBrowser();

    try {
      const page = await openSurface(browser);
      const crosshair = page.locator('svg > g > g[aria-hidden="true"]');
      await page.locator("svg").focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowRight");
      expect(await crosshair.count()).toBe(1);
      await page.evaluate((source) => {
        const script = document.createElement("script");
        script.textContent = `window.afterSave = ${source}`;
        document.head.append(script);
        window.told = [];
      }, String(end));
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => window.edits.length)).toBe(1);
      expect.soft(await crosshair.count()).toBe(0);
      expect.soft(await page.evaluate(() => window.told)).toEqual(["save", null]);
    } finally {
      await browser.close();
    }
  });
}

test("presence stays under a pointer that rests while the view zooms and fits", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const told = () => page.evaluate(() => window.told.splice(0));
    const pen = { tool: "pen", color: "white", drawing: false };
    await page.mouse.move(700, 400);
    expect(await told()).toEqual([{ ...pen, at: { x: 200, y: 100 } }]);
    await page.evaluate(() => window.drawing.zoom(2));
    expect.soft(await told()).toEqual([{ ...pen, at: { x: 100, y: 50 } }]);
    await page.evaluate(() => window.drawing.fit());
    expect.soft(await told()).toEqual([{ ...pen, at: { x: 200, y: 100 } }]);

    await page.mouse.move(500, 10);
    await page.locator("button").hover();
    await page.locator("svg").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await told();
    await page.evaluate(() => window.drawing.zoom(2));
    expect.soft(await told()).toEqual([{ ...pen, at: { x: 40, y: 0 } }]);
  } finally {
    await browser.close();
  }
});

const drawLine = (page: Awaited<ReturnType<typeof openSurface>>) =>
  page.evaluate(() => {
    const ink = JSON.stringify({ d: "M-100 0H100", x: 0, y: 0, width: 4, color: "white" });

    window.drawing.render([{ id: "line", writer: "Ann", ink }]);
    window.drawing.tool("select");
  });

test("a stroke takes the pointer up to 12 pixels beside its ink, also when zoomed in", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    const svg = page.locator("svg");
    await drawLine(page);

    for (const zoom of [1, 2]) {
      await page.evaluate((by) => {
        window.drawing.fit();
        window.drawing.zoom(by);
      }, zoom);
      expect(await svg.getAttribute("data-zoom")).toBe(String(zoom * 100));
      const picked: Record<string, string | null> = {};

      for (const beside of [-14, -10, 10, 14]) {
        await page.mouse.click(500, 300 + beside);
        picked[beside] = (await svg.getAttribute("data-selected")) || null;
      }

      expect.soft(picked, `at ${zoom * 100}%`).toEqual({
        "-14": null,
        "-10": "line",
        "10": "line",
        "14": null,
      });
    }
  } finally {
    await browser.close();
  }
});

test("the browser paints the ink of a stroke and not the wider path that takes the pointer", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);
    await drawLine(page);
    await page.addStyleTag({
      content: `body { background: black }
        button { display: none }
        [data-mark] path { stroke: red }
        [data-mark] path:not([data-ink]) { stroke: lime }`,
    });
    expect(await page.locator("[data-mark] path:not([data-ink])").count()).toBe(1);
    const shot = (await page.screenshot()).toString("base64");

    const painted = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const { width, height } = image;
      const canvas = new OffscreenCanvas(width, height).getContext("2d")!;
      canvas.drawImage(image, 0, 0);
      const { data } = canvas.getImageData(0, 0, width, height);

      const count = (channel: number) =>
        data.filter((value, at) => at % 4 === channel && value > 200).length;

      return { ink: count(0), wider: count(1) };
    }, shot);

    expect(painted.wider).toBe(0);
    expect(painted.ink).toBeGreaterThan(500);
  } finally {
    await browser.close();
  }
});

test("an app can paint the two inks in the colors of its theme", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const painted = () =>
      page
        .locator("[data-ink]")
        .evaluateAll((paths) => paths.map((path) => getComputedStyle(path).stroke));

    await page.evaluate(() => {
      const ink = { d: "M0 0L50 50", x: 0, y: 0, width: 4 };
      const svg = document.querySelector("svg")!;
      const callbacks = { save() {}, select() {}, zoom() {} };

      const marks = (["white", "red"] as const).map((color) => ({
        id: color,
        writer: "You",
        ink: JSON.stringify({ ...ink, color }),
      }));

      window.drawing.dispose();
      document.body.style.setProperty("--ink", "#102030");
      window.drawing = window.surface(svg, callbacks, null, { white: "var(--ink)" });
      window.drawing.render(marks);
    });
    expect(await painted()).toEqual(["rgb(16, 32, 48)", "rgb(220, 31, 58)"]);
    await page.evaluate(() => document.body.style.setProperty("--ink", "#405060"));
    expect(await painted()).toEqual(["rgb(64, 80, 96)", "rgb(220, 31, 58)"]);
  } finally {
    await browser.close();
  }
});

async function openRows(browser: Awaited<ReturnType<typeof launchBrowser>>) {
  const page = await openSurface(browser);

  await page.evaluate(() => {
    window.marks = ["a", "b", "c"].map((id, i) => ({
      id,
      writer: "You",
      ink: JSON.stringify({ d: "M-100 0H100", x: 0, y: i * 100 - 100, width: 4, color: "white" }),
    }));
    window.drawing.render(window.marks);
    window.drawing.tool("select");
  });

  return {
    page,
    pressed: () =>
      page
        .locator('[data-mark][aria-pressed="true"]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark"))),
    edits: () =>
      page.evaluate(() =>
        window.edits.splice(0).map(([id, ink]): Array<unknown> => {
          if (!ink) {
            return [id];
          }

          const { x, y }: { x: number; y: number } = JSON.parse(ink);

          return [id, x, y];
        }),
      ),
    reported: () => page.locator("svg").getAttribute("data-selected"),
    drag: async (from: [number, number], to: [number, number]) => {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 3 });
      await page.mouse.up();
    },
    shiftClick: async (x: number, y: number) => {
      await page.keyboard.down("Shift");
      await page.mouse.click(x, y);
      await page.keyboard.up("Shift");
    },
  };
}

test("shift-click adds and removes marks, and a drag moves all that are selected", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, reported, drag, shiftClick } = await openRows(browser);
    await page.mouse.click(500, 200);
    expect(await reported()).toBe("a");
    await shiftClick(500, 300);
    expect(await pressed()).toEqual(["a", "b"]);
    expect(await reported()).toBe("");
    expect(await page.locator("[data-mark] > rect").count()).toBe(2);

    await drag([500, 300], [530, 320]);
    expect(await edits()).toEqual([
      ["a", 30, -80],
      ["b", 30, 20],
    ]);
    expect(await pressed()).toEqual(["a", "b"]);

    await page.keyboard.press("ArrowLeft");
    expect(await edits()).toEqual([
      ["a", 29, -80],
      ["b", 29, 20],
    ]);

    await shiftClick(500, 220);
    expect(await pressed()).toEqual(["b"]);
    expect(await reported()).toBe("b");
    await page.keyboard.press("ArrowRight");
    expect(await edits()).toEqual([["b", 30, 20]]);

    await shiftClick(500, 220);
    await page.mouse.click(500, 220);
    expect(await pressed()).toEqual(["a"]);
    await drag([500, 400], [500, 410]);
    expect(await edits()).toEqual([["c", 0, 110]]);
    expect(await pressed()).toEqual(["c"]);

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Enter");
    expect(await pressed()).toEqual(["b", "c"]);
    await page.keyboard.press("Delete");
    expect(await edits()).toEqual([["c"], ["b"]]);
    expect(await reported()).toBe("");
  } finally {
    await browser.close();
  }
});

test("a held selection shortcut toggles the focused stroke once per press", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed } = await openRows(browser);
    await page.mouse.click(500, 200);
    await page.keyboard.press("Tab");

    for (const key of ["Enter", "Space"]) {
      await page.keyboard.down("Shift");

      for (const expected of [["a", "b"], ["a"]]) {
        await page.keyboard.down(key);
        expect(await pressed()).toEqual(expected);
        await page.keyboard.down(key);
        expect(await pressed()).toEqual(expected);
        await page.keyboard.up("Shift");
        await page.keyboard.down(key);
        expect(await pressed()).toEqual(expected);
        await page.keyboard.up(key);
        await page.keyboard.down("Shift");
      }

      await page.keyboard.up("Shift");
    }
  } finally {
    await browser.close();
  }
});

test("a marquee selects the marks that are wholly inside, at any pan and zoom", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, reported, drag } = await openRows(browser);
    const marquee = page.locator("svg > g > rect");
    await page.mouse.move(650, 350);
    await page.mouse.down();
    await page.mouse.move(350, 150);
    expect(await marquee.count()).toBe(1);
    expect(await marquee.getAttribute("width")).toBe("300");
    await page.mouse.up();
    expect(await marquee.count()).toBe(0);
    expect(await pressed()).toEqual(["a", "b"]);
    await page.keyboard.press("ArrowDown");
    expect(await edits()).toEqual([
      ["a", 0, -99],
      ["b", 0, 1],
    ]);

    await page.keyboard.down("Shift");
    await drag([350, 370], [650, 430]);
    await page.keyboard.up("Shift");
    expect(await pressed()).toEqual(["a", "b", "c"]);

    await drag([350, 150], [550, 450]);
    expect(await pressed()).toEqual([]);
    await page.mouse.move(350, 150);
    await page.mouse.down();
    await page.mouse.move(650, 350);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await marquee.count()).toBe(0);
    expect(await pressed()).toEqual([]);

    await page.evaluate(() => window.drawing.zoom(0.5));
    await drag([440, 285], [560, 360]);
    expect(await pressed()).toEqual(["b", "c"]);
    await drag([500, 300], [510, 300]);
    expect(await edits()).toEqual([
      ["b", 20, 1],
      ["c", 20, 100],
    ]);
    await page.mouse.click(300, 200);
    expect(await pressed()).toEqual([]);
    expect(await reported()).toBeNull();
    expect(await edits()).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("moving several marks keeps what others change before and between the saves", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, drag } = await openRows(browser);
    await drag([350, 150], [650, 450]);
    expect(await pressed()).toEqual(["a", "b", "c"]);
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(510, 300);
    await page.evaluate(() => {
      const b = window.marks[1]!;
      b.ink = JSON.stringify({ ...JSON.parse(b.ink), y: 50, color: "red" });
      window.drawing.render(window.marks);
      window.afterSave = () => {
        window.afterSave = undefined;
        const c = window.marks[2]!;
        c.ink = JSON.stringify({ ...JSON.parse(c.ink), y: 150 });
        window.drawing.render(window.marks);
      };
    });
    expect(await page.locator('[data-mark="b"]').getAttribute("transform")).toBe(
      "translate(10 50)",
    );
    await page.mouse.up();
    expect(await edits()).toEqual([
      ["a", 10, -100],
      ["b", 10, 50],
      ["c", 10, 150],
    ]);
    expect(await page.evaluate(() => window.marks[1]!.ink)).toContain('"color":"red"');

    await page.mouse.move(500, 350);
    await page.mouse.down();
    await page.mouse.move(520, 350);
    await page.evaluate(() => {
      window.marks.splice(1, 1);
      window.drawing.render(window.marks);
    });
    await page.mouse.up();
    expect(await edits()).toEqual([
      ["a", 30, -100],
      ["c", 30, 150],
    ]);
    await page.keyboard.press("ArrowUp");
    expect(await edits()).toEqual([
      ["a", 30, -101],
      ["c", 30, 149],
    ]);

    await page.evaluate(() => {
      window.afterSave = () => window.drawing.dispose();
    });
    await page.keyboard.press("ArrowUp");
    expect(await edits()).toEqual([["a", 30, -102]]);
  } finally {
    await browser.close();
  }
});

test("a second finger gives up a marquee or a move and zooms instead", async (context) => {
  const browser = await launchBrowser();

  try {
    if (browser.browserType().name() !== "chromium") {
      context.skip();
    }

    const { page, pressed, edits, drag } = await openRows(browser);
    const session = await page.context().newCDPSession(page);

    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: Array<[number, number]>) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at.map(([x, y], id) => ({ x, y, id })),
      });

    await touch("touchStart", [[350, 150]]);
    await touch("touchMove", [[650, 350]]);
    await touch("touchEnd", []);
    expect(await pressed()).toEqual(["a", "b"]);

    await touch("touchStart", [[500, 300]]);
    await touch("touchMove", [[520, 300]]);
    await touch("touchStart", [
      [520, 300],
      [620, 300],
    ]);
    await touch("touchMove", [
      [470, 300],
      [670, 300],
    ]);
    await touch("touchEnd", []);
    expect(await edits()).toEqual([]);
    expect(await pressed()).toEqual(["a", "b"]);
    expect(await page.locator("svg").getAttribute("data-zoom")).toBe("200");
    expect(await page.locator('[data-mark="a"]').getAttribute("transform")).toBe(
      "translate(0 -100)",
    );

    await page.evaluate(() => window.drawing.fit());
    await page.mouse.click(300, 100);
    await touch("touchStart", [[350, 150]]);
    await touch("touchMove", [[650, 350]]);
    await touch("touchStart", [
      [650, 350],
      [750, 350],
    ]);
    await touch("touchEnd", []);
    expect(await pressed()).toEqual([]);
    expect(await page.locator("svg > g > rect").count()).toBe(0);
    await drag([350, 150], [650, 250]);
    expect(await pressed()).toEqual(["a"]);
  } finally {
    await browser.close();
  }
});

test("an app with saveAll gets one group for several marks, and save for one", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, drag } = await openRows(browser);

    await page.evaluate(() => {
      window.groups = [];
      const svg = document.querySelector("svg")!;
      window.drawing.dispose();
      window.drawing = window.surface(svg, {
        save: (id, ink) => window.edits.push([id, ink]),
        saveAll: (changes) => window.groups.push(changes),
        select() {},
        zoom() {},
      });
      window.drawing.render(window.marks);
    });

    const groups = () =>
      page.evaluate(() =>
        window.groups.splice(0).map((group) =>
          group.map(({ id, ink }) => {
            const { x }: { x: unknown } = ink ? JSON.parse(ink) : { x: "" };

            return [id, x];
          }),
        ),
      );

    await drag([350, 150], [650, 350]);
    expect(await pressed()).toEqual(["a", "b"]);
    await drag([500, 200], [530, 200]);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Delete");
    expect(await groups()).toEqual([
      [
        ["a", 30],
        ["b", 30],
      ],
      [
        ["a", 1],
        ["b", 1],
      ],
      [
        ["a", ""],
        ["b", ""],
      ],
    ]);
    expect(await edits()).toEqual([]);

    await page.mouse.move(500, 200);
    await page.mouse.down();
    await page.mouse.move(510, 200);
    await page.evaluate(() => window.drawing.render(window.marks.slice(1)));
    await page.mouse.up();
    expect(await groups()).toEqual([]);
    expect(await edits()).toEqual([["b", 10, 0]]);
  } finally {
    await browser.close();
  }
});

async function openHeld(browser: Awaited<ReturnType<typeof launchBrowser>>) {
  const rows = await openRows(browser);
  const { page, drag } = rows;

  await page.evaluate(() => {
    const svg = document.querySelector("svg")!;
    window.groups = [];
    window.drawing.dispose();

    const callbacks = {
      show(changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) {
        const inks = new Map(changes.map(({ id, ink }) => [id, ink]));
        window.marks = window.marks.map((mark) => ({
          ...mark,
          ink: inks.get(mark.id) ?? mark.ink,
        }));
        window.drawing.render(window.marks);
      },
      save(id: string | null, ink: string) {
        window.edits.push([id, ink]);
        callbacks.show(id === null ? [] : [{ id, ink }]);
      },
      saveAll(changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) {
        window.groups.push(changes);
        callbacks.show(changes);
      },
      select(id: string | null) {
        svg.dataset["selected"] = id ?? "";
        window.afterSelect?.();
      },
      zoom() {},
    };

    window.drawing = window.surface(svg, callbacks);
    window.drawing.render(window.marks);
  });
  await drag([350, 150], [650, 350]);

  return {
    ...rows,
    groups: () =>
      page.evaluate(() =>
        window.groups.splice(0).map((group) =>
          group.map(({ id, ink }): Array<unknown> => {
            if (!ink) {
              return [id];
            }

            const { x, y }: { x: number; y: number } = JSON.parse(ink);

            return [id, x, y];
          }),
        ),
      ),
    places: () =>
      page
        .locator("[data-mark]")
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform"))),
    focused: () =>
      page.evaluate(
        () => document.activeElement?.getAttribute("data-mark") ?? document.activeElement?.tagName,
      ),
    hold: async (key: string, times: number) => {
      for (let i = 0; i < times; i++) {
        await page.keyboard.down(key);
      }
    },
  };
}

const moved = (x: number) => [
  ["a", x, -100],
  ["b", x, 0],
];

const start = ["translate(0 -100)", "translate(0 0)", "translate(0 100)"];

test("the app can end a move once before rolling the drawing back", async () => {
  await using browser = await launchBrowser();
  const { page, groups, edits, hold } = await openHeld(browser);
  const commit = () => page.evaluate(() => window.drawing.commitMove());
  await page.mouse.move(500, 200);
  await page.mouse.down();
  await page.mouse.move(545, 200);
  expect(await groups()).toEqual([]);
  await commit();
  expect(await groups(), "the drag still on screen").toEqual([moved(45)]);
  await commit();
  await page.mouse.move(600, 210);
  await page.mouse.up();
  expect(await groups()).toEqual([]);
  await hold("ArrowLeft", 3);
  await commit();
  expect(await groups(), "the held keys").toEqual([moved(42)]);
  await page.keyboard.up("ArrowLeft");
  expect(await groups()).toEqual([]);
  await page.evaluate(() => window.drawing.tool("pen"));
  await page.mouse.down();
  await page.mouse.move(510, 440);
  await commit();
  expect(await edits()).toEqual([]);
  await page.mouse.up();
  expect(await page.evaluate(() => window.edits.map(([id]) => id))).toEqual([null]);
});

test("a stroke preview ends once on cancellation or just before saving", async () => {
  await using browser = await launchBrowser();
  const page = await openSurface(browser);

  const shown = await page.evaluateHandle(() => {
    window.drawing.dispose();
    const events: Array<boolean | "save"> = [];
    window.drawing = window.surface(document.querySelector("svg")!, {
      strokePreview: (active) => events.push(active),
      save: () => events.push("save"),
      select() {},
      zoom() {},
    });
    window.drawing.tool("pen");

    return events;
  });

  const events = () => shown.evaluate((all) => all.splice(0));
  await page.mouse.move(180, 280);
  await page.mouse.down();
  await page.mouse.move(220, 320);
  await page.evaluate(() => window.dispatchEvent(new FocusEvent("blur")));
  expect(await events()).toEqual([true]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await events(), "cancel while the cursor is hidden").toEqual([false]);
  await page.mouse.click(220, 340);
  expect(await events()).toEqual([true, false, "save"]);
  await page.evaluate(() => window.drawing.tool("box"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Enter");
  expect(await events()).toEqual([true, false, "save"]);
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.drawing.dispose());
  expect(await events()).toEqual([true, false]);
});

test("held arrows show each step and save the whole move once, when the last one goes up", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, groups, places, hold } = await openHeld(browser);
    await hold("ArrowRight", 60);
    expect(await places()).toEqual(["translate(60 -100)", "translate(60 0)", start[2]]);
    expect(await groups()).toEqual([]);
    await page.keyboard.down("Shift");
    await hold("ArrowDown", 2);
    await page.keyboard.up("Shift");
    await page.keyboard.up("ArrowRight");
    expect(await groups()).toEqual([]);
    await page.keyboard.up("ArrowDown");
    expect(await groups()).toEqual([
      [
        ["a", 60, -80],
        ["b", 60, 20],
      ],
    ]);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.locator("button").focus();
    expect(await groups()).toEqual([]);
    expect(await pressed()).toEqual(["a", "b"]);

    await page.locator("svg").focus();
    await hold("ArrowLeft", 1);
    await hold("ArrowRight", 1);
    await page.keyboard.up("ArrowLeft");
    await page.keyboard.up("ArrowRight");
    expect(await groups()).toEqual([]);

    await page.mouse.click(500, 400);
    await hold("ArrowUp", 30);
    expect(await edits()).toEqual([]);
    await page.keyboard.up("ArrowUp");
    expect(await edits()).toEqual([["c", 0, 70]]);
    await page.keyboard.press("Shift+ArrowUp");
    expect(await edits()).toEqual([["c", 0, 60]]);
    expect(await groups()).toEqual([]);

    await hold("Meta", 1);
    await hold("ArrowUp", 2);
    await page.keyboard.up("Meta");
    expect(await edits()).toEqual([["c", 0, 58]]);
    await page.keyboard.up("ArrowUp");
    expect(await edits()).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("a drawing inside a shadow root keeps a held move and takes focus after a delete", async () => {
  await using browser = await launchBrowser();
  const { page, groups } = await openHeld(browser);
  await page.locator("svg").evaluate((svg) => {
    const host = document.createElement("div");
    svg.before(host);
    host.attachShadow({ mode: "open" }).append(svg);
  });

  await page.locator('[data-mark="b"]').focus();

  for (let step = 0; step < 6; step++) {
    await page.keyboard.down("ArrowRight");
    await page.evaluate(() => window.drawing.render(window.marks));
  }

  await page.keyboard.up("ArrowRight");
  expect(await groups()).toEqual([moved(6)]);
  await page.keyboard.press("Delete");
  expect(await page.locator("svg:focus").count()).toBe(1);
  await page.keyboard.press("Tab");
  expect(await page.locator("[data-mark]:focus").getAttribute("data-mark")).toBe("c");
});

test("a held move is saved once before the next command, and when the focus leaves", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, groups, places, focused, hold } = await openHeld(browser);

    await hold("ArrowRight", 5);
    await page.locator("button").focus();
    expect(await groups()).toEqual([moved(5)]);
    await page.keyboard.up("ArrowRight");

    await page.locator("svg").focus();
    await hold("ArrowRight", 5);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await groups()).toEqual([moved(10)]);
    await page.keyboard.up("ArrowRight");

    await hold("ArrowRight", 5);
    await page.keyboard.down("Control");
    expect(await groups()).toEqual([moved(15)]);
    await page.keyboard.up("Control");
    await page.keyboard.up("ArrowRight");

    await hold("ArrowRight", 5);
    await page.evaluate(() => window.drawing.tool("select"));
    expect(await groups()).toEqual([moved(20)]);
    await page.keyboard.up("ArrowRight");

    await hold("ArrowRight", 100);
    await page.mouse.move(690, 200);
    await page.mouse.down();
    expect(await groups()).toEqual([moved(120)]);
    await page.keyboard.up("ArrowRight");
    await page.mouse.move(700, 200);
    await page.mouse.up();
    expect(await groups()).toEqual([moved(130)]);
    expect(await pressed()).toEqual(["a", "b"]);

    await hold("ArrowRight", 5);
    await page.keyboard.press("Tab");
    expect(await groups()).toEqual([moved(135)]);
    await page.keyboard.up("ArrowRight");
    expect(await focused()).toBe("b");

    await hold("ArrowRight", 5);
    await page.keyboard.press("Delete");
    await page.keyboard.up("ArrowRight");
    expect(await groups()).toEqual([moved(140), [["a"], ["b"]]]);
    expect(await places()).toEqual([start[2]]);
    expect(await edits()).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("a held move keeps what others change, also when they erase a stroke of it", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, groups, places, focused, hold } = await openHeld(browser);
    await page.locator('[data-mark="b"]').focus();
    await hold("ArrowRight", 5);
    await page.evaluate(() => {
      const [a, b, c] = window.marks;
      const ink = JSON.stringify({ ...JSON.parse(b!.ink), y: 50, color: "red" });
      window.marks = [{ ...b!, ink }, a!, c!];
      window.drawing.render(window.marks);
    });
    expect(await groups()).toEqual([]);
    expect(await focused()).toBe("b");
    expect(await places()).toEqual(["translate(5 50)", "translate(5 -100)", start[2]]);
    await hold("ArrowRight", 5);
    await page.keyboard.up("ArrowRight");
    expect(await groups()).toEqual([
      [
        ["a", 10, -100],
        ["b", 10, 50],
      ],
    ]);
    expect(await page.evaluate(() => window.marks[0]!.ink)).toContain('"color":"red"');

    await hold("ArrowRight", 5);
    await page.evaluate(() => {
      window.marks = window.marks.slice(1);
      window.drawing.render(window.marks);
    });
    expect(await focused()).toBe("svg");
    expect(await edits()).toEqual([]);
    await hold("ArrowRight", 5);
    await page.keyboard.up("ArrowRight");
    expect(await edits()).toEqual([["a", 20, -100]]);
    expect(await pressed()).toEqual(["a"]);

    await page.locator('[data-mark="a"]').focus();
    await hold("ArrowRight", 5);
    await page.evaluate(() => window.drawing.render(window.marks.slice(1)));
    await page.evaluate(() => window.drawing.render(window.marks));
    expect(await focused()).toBe("svg");
    await hold("ArrowRight", 5);
    await page.keyboard.up("ArrowRight");
    expect(await pressed()).toEqual([]);
    expect(await places()).toEqual(["translate(20 -100)", start[2]]);
    expect(await edits()).toEqual([]);
    expect(await groups()).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("Escape and dispose give up a held move", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, groups, places, drag, hold } = await openHeld(browser);
    await hold("ArrowRight", 5);
    await page.keyboard.press("Escape");
    await hold("ArrowRight", 5);
    await page.keyboard.up("ArrowRight");
    expect(await places()).toEqual(start);
    expect(await pressed()).toEqual([]);

    await drag([350, 150], [650, 350]);
    await hold("ArrowRight", 5);
    await page.evaluate(() => window.drawing.dispose());
    expect(await places()).toEqual(start);
    await page.locator("button").focus();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.keyboard.up("ArrowRight");
    expect(await groups()).toEqual([]);
    expect(await edits()).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("the focus goes to the drawing when its focused stroke goes, unless the app has moved it", async () => {
  const browser = await launchBrowser();

  try {
    const { page, focused } = await openHeld(browser);
    await page.locator('[data-mark="a"]').focus();
    await page.keyboard.press("Delete");
    expect(await focused()).toBe("svg");
    await page.keyboard.press("Tab");
    expect(await focused()).toBe("c");
    await page.evaluate(() => window.drawing.render([]));
    expect(await focused()).toBe("svg");

    await page.evaluate(() => window.drawing.render(window.marks));
    await page.locator('[data-mark="c"]').focus();
    await page.keyboard.press("Enter");
    await page.evaluate(() => {
      window.afterSelect = () => document.querySelector("button")?.focus();
      window.drawing.render([]);
    });
    expect(await focused()).toBe("BUTTON");
  } finally {
    await browser.close();
  }
});

test("a press during a held move finds the stroke where the person sees it, also when the app renders late", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, edits, groups, hold } = await openHeld(browser);

    await page.evaluate(() => {
      const { render } = window.drawing;
      window.drawing.render = (marks) => queueMicrotask(() => render(marks));
    });
    await hold("ArrowDown", 100);
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("ArrowDown");
    expect(await pressed()).toEqual(["a"]);
    expect(await groups()).toEqual([
      [
        ["a", 0, 0],
        ["b", 0, 100],
      ],
    ]);
    expect(await edits()).toEqual([]);
  } finally {
    await browser.close();
  }
});

async function openCopies(browser: Awaited<ReturnType<typeof launchBrowser>>) {
  const held = await openHeld(browser);
  const { page, drag } = held;

  await page.evaluate(() => {
    const svg = document.querySelector("svg")!;
    let number = 0;
    window.copied = [];
    window.kept = [];
    window.drawing.dispose();
    document.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "d") {
        window.kept.push(event.defaultPrevented);
        event.preventDefault();
      }
    });

    const callbacks = {
      save(id: string | null, ink: string) {
        window.edits.push([id, ink]);
      },
      saveAll(changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) {
        window.groups.push(changes);
      },
      addAll(inks: ReadonlyArray<string>) {
        const added = inks.map((ink) => ({ id: `new${number++}`, writer: "You", ink }));
        window.copied.push(inks);
        window.marks = [...added.toReversed(), ...window.marks];
        window.afterAdd?.();

        return added.map(({ id }) => id);
      },
      select() {},
      zoom() {},
    };

    window.drawing = window.surface(svg, callbacks);
    window.drawing.render(window.marks);
    window.afterAdd = () => window.drawing.render(window.marks);
  });
  await drag([350, 150], [650, 350]);

  return {
    ...held,
    copied: () =>
      page.evaluate(() =>
        window.copied.splice(0).map((inks) =>
          inks.map((ink) => {
            const { x, y }: { x: number; y: number } = JSON.parse(ink);

            return [x, y];
          }),
        ),
      ),
    taken: () => page.evaluate(() => window.kept.splice(0)),
    render: () => page.evaluate(() => window.drawing.render(window.marks)),
    late: () =>
      page.evaluate(() => {
        window.afterAdd = undefined;
      }),
  };
}

test("Ctrl+D and Command+D add one shifted group, select it, and leave the originals", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, places, groups, copied, focused, hold } = await openCopies(browser);
    await page.keyboard.down("Control");
    await hold("d", 5);
    await page.keyboard.up("d");
    await page.keyboard.up("Control");
    expect(await copied()).toEqual([
      [
        [16, -84],
        [16, 16],
      ],
    ]);
    expect(await pressed()).toEqual(["new1", "new0"]);
    expect(await focused()).toBe("new0");
    expect((await places()).slice(2)).toEqual(start);

    await page.keyboard.press("ArrowRight");
    expect(await groups()).toEqual([
      [
        ["new0", 17, -84],
        ["new1", 17, 16],
      ],
    ]);
    await page.keyboard.press("Meta+D");
    expect(await copied()).toEqual([
      [
        [32, 32],
        [32, -68],
      ],
    ]);
    expect(await pressed()).toEqual(["new3", "new2"]);

    await page.mouse.click(500, 400);
    expect(await pressed()).toEqual(["c"]);
    await page.keyboard.press("Control+d");
    expect(await copied()).toEqual([[[16, 116]]]);
    expect(await pressed()).toEqual(["new4"]);
  } finally {
    await browser.close();
  }
});

test("copies keep the stacking order even when selected from the top down", async () => {
  await using browser = await launchBrowser();
  const { page, copied } = await openCopies(browser);
  await page.locator('[data-mark="b"]').focus();
  await page.keyboard.press("Enter");
  await page.locator('[data-mark="a"]').focus();
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Control+d");

  expect(await copied()).toEqual([
    [
      [16, -84],
      [16, 16],
    ],
  ]);
});

test("a tap on a drawing in a shadow root closes an open popover, inside or outside of it", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    await page.evaluate(() => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.append(document.querySelector("svg")!);

      for (const [parent, id] of [
        [root, "inside"],
        [document.body, "outside"],
      ] as const) {
        const menu = document.createElement("div");
        menu.id = id;
        menu.popover = "auto";
        menu.textContent = "Menu";
        parent.append(menu);
      }
    });

    for (const id of ["inside", "outside"]) {
      const menu = page.locator(`#${id}`);
      await menu.evaluate((node: HTMLElement) => node.showPopover());
      expect(await menu.isVisible()).toBe(true);
      await page.touchscreen.tap(100, 500);
      await expect.poll(() => menu.isVisible(), { message: id }).toBe(false);
    }
  } finally {
    await browser.close();
  }
});

test("a browser without popovers also keeps the tap after a stroke", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const isKept = await page.evaluate(() => {
      const { supports } = CSS;
      const { querySelector } = Document.prototype;

      CSS.supports = (...given: [string]) =>
        !given[0].includes(":popover-open") && supports.apply(CSS, given);

      Document.prototype.querySelector = function (selector: string) {
        if (selector.includes(":popover-open")) {
          throw new DOMException("Not a valid selector", "SyntaxError");
        }

        return querySelector.call(this, selector);
      };

      const touch = new Event("touchstart", { bubbles: true, cancelable: true });
      document.querySelector("svg")!.dispatchEvent(touch);

      return touch.defaultPrevented;
    });

    expect(isKept).toBe(true);
  } finally {
    await browser.close();
  }
});

test("in a shadow root the copies take focus, so the next command reaches them", async () => {
  await using browser = await launchBrowser();
  const { page, groups } = await openCopies(browser);
  await page.locator("svg").evaluate((svg) => {
    const host = document.createElement("div");
    svg.before(host);
    host.attachShadow({ mode: "open" }).append(svg);
  });

  await page.locator('[data-mark="a"]').focus();
  await page.keyboard.press("Control+d");
  expect(await page.locator("[data-mark]:focus").getAttribute("data-mark")).toBe("new0");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  expect(await groups()).toEqual([
    [
      ["new0", 17, -84],
      ["new1", 17, 16],
    ],
    [["new0"], ["new1"]],
  ]);
});

test("Ctrl+D copies a held move from where the person sees it, after the move is saved", async () => {
  const browser = await launchBrowser();

  try {
    const { page, groups, copied, hold } = await openCopies(browser);
    await page.keyboard.down("Control");
    await hold("ArrowRight", 5);
    await page.keyboard.press("d");
    expect(await groups()).toEqual([moved(5)]);
    expect(await copied()).toEqual([
      [
        [21, -84],
        [21, 16],
      ],
    ]);
  } finally {
    await browser.close();
  }
});

test("Ctrl+D stays with the browser when there is nothing to copy here", async () => {
  const browser = await launchBrowser();

  try {
    const { page, copied, taken } = await openCopies(browser);
    await page.keyboard.press("Control+Shift+D");
    await page.keyboard.press("Control+Alt+d");
    await page.keyboard.press("d");
    await page.locator("button").focus();
    await page.keyboard.press("Control+d");
    await page.locator("svg").focus();
    await page.mouse.move(500, 200);
    await page.mouse.down();
    await page.keyboard.press("Control+d");
    await page.mouse.up();
    await page.keyboard.press("Escape");
    await page.locator("svg").focus();
    await page.keyboard.press("Control+d");
    await page.evaluate(() => window.drawing.tool("pen"));
    await page.keyboard.press("Control+d");
    expect(await taken()).toEqual(Array(7).fill(false));
    expect(await copied()).toEqual([]);

    await page.evaluate(() => {
      window.drawing.dispose();
      window.drawing = window.surface(document.querySelector("svg")!, {
        save() {},
        select() {},
        zoom() {},
      });
      window.drawing.render(window.marks);
    });
    await page.mouse.click(500, 200);
    await page.keyboard.press("Control+d");
    expect(await taken()).toEqual([false]);
  } finally {
    await browser.close();
  }
});

test("late copies are selected only while the person has done nothing else", async () => {
  const browser = await launchBrowser();

  try {
    const { page, pressed, focused, late, render } = await openCopies(browser);
    await late();
    await page.keyboard.press("Control+d");
    expect(await pressed()).toEqual(["a", "b"]);
    await render();
    expect(await pressed()).toEqual(["new1", "new0"]);

    await page.keyboard.press("Control+d");
    await page.mouse.click(500, 400);
    await render();
    expect(await pressed()).toEqual(["c"]);

    await page.keyboard.press("Control+d");
    await page.keyboard.press("Enter");
    await render();
    expect(await pressed()).toEqual(["c"]);

    await page.locator('[data-mark="c"]').focus();
    await page.keyboard.press("Control+d");
    await page.locator("button").focus();
    await render();
    expect(await pressed()).toEqual(["c"]);
    expect(await focused()).toBe("BUTTON");

    await page.locator('[data-mark="c"]').focus();
    await page.evaluate(() => {
      window.afterAdd = () => window.drawing.dispose();
    });
    await page.keyboard.press("Control+d");
    await render();
    expect(await pressed()).toEqual(["c"]);
  } finally {
    await browser.close();
  }
});

test.runIf(browserName() === "chromium")(
  "the live stroke has a layer without the saved marks, so a move does not raster them",
  async () => {
    const browser = await launchBrowser();

    try {
      const page = await openSurface(browser);
      await page.evaluate(() => {
        for (let i = 0; i < 40; i++) {
          const ink = { d: `M-400 ${i * 10 - 200}L400 ${i * 10 - 190}`, x: 0, y: 0 };
          const value = JSON.stringify({ ...ink, width: 4, color: "white" });
          window.marks.push({ id: `saved-${i}`, writer: "You", ink: value });
        }

        window.drawing.render(window.marks);
      });

      async function draw(y: number) {
        await page.mouse.move(200, y);
        await page.mouse.down();
        await page.mouse.move(400, y + 100);
      }

      async function settle() {
        await page.screenshot();
        await page.waitForTimeout(100);
      }

      const session = await page.context().newCDPSession(page);
      const layers = new Map<string, number>();
      session.on("LayerTree.layerTreeDidChange", (tree) => {
        layers.clear();

        for (const { layerId, drawsContent, width, paintCount } of tree.layers ?? []) {
          if (drawsContent && width) {
            layers.set(layerId, paintCount);
          }
        }
      });
      await session.send("DOM.enable");
      await session.send("LayerTree.enable");

      async function strokes() {
        await settle();
        await expect.poll(() => layers.size).toBeGreaterThan(0);
        const drawn: Array<{ layerId: string; paths: number; paints: number }> = [];

        for (const [layerId, paints] of layers) {
          const { snapshotId } = await session.send("LayerTree.makeSnapshot", { layerId });
          const { commandLog } = await session.send("LayerTree.snapshotCommandLog", { snapshotId });

          const paths = commandLog.filter((each) =>
            /draw(?:Path|Line)/u.test(JSON.stringify(each)),
          ).length;

          if (paths) {
            drawn.push({ layerId, paths, paints });
          }
        }

        return drawn.toSorted((a, b) => b.paths - a.paths);
      }

      await settle();
      await draw(100);
      await settle();
      await page.mouse.up();
      const savedStrokes = 41;
      const [saved, ...none] = await strokes();
      expect(saved?.paths).toBe(savedStrokes);
      expect(none).toEqual([]);
      await draw(200);
      const [still, live, ...others] = await strokes();
      expect(still).toEqual(saved);
      expect(live?.paths).toBe(1);
      expect(others).toEqual([]);
      await page.mouse.up();
      expect(await strokes()).toEqual([
        { layerId: saved?.layerId, paths: savedStrokes + 1, paints: saved!.paints + 1 },
      ]);
    } finally {
      await browser.close();
    }
  },
);

type Page = Awaited<ReturnType<typeof openSurface>>;

async function difference(page: Page, one: Buffer, other: Buffer) {
  return page.evaluate(
    async (images) => {
      const [a, b] = await Promise.all(
        images.map(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          canvas.drawImage(image, 0, 0);

          return canvas.getImageData(0, 0, image.width, image.height).data;
        }),
      );

      return a!.filter((value, i) => Math.abs(value - b![i]!) > 24).length;
    },
    [one.toString("base64"), other.toString("base64")],
  );
}

async function drawByKeyboard(page: Page) {
  await page.addStyleTag({
    content: "body { background: #090909 } [aria-hidden] { display: none }",
  });
  await page.locator("svg").focus();
  await page.keyboard.press("Enter");

  for (const key of ["Right", "Right", "Down", "Right", "Up", "Up", "Left"]) {
    await page.keyboard.press(`Shift+Arrow${key}`);
  }
}

test("a stroke looks the same before and after it is saved, also after a zoom", async () => {
  const browser = await launchBrowser();

  try {
    const page = await openSurface(browser);

    const unsaved = () =>
      page.locator("svg > g > g:not([data-mark]):not([aria-hidden]) > path").count();

    await page.addStyleTag({
      content: "body { background: #090909 } [aria-hidden] { display: none }",
    });
    await page.evaluate(() => {
      window.drawing.color("red");
      window.drawing.zoom(1.37);
    });
    const empty = await page.screenshot();
    await page.mouse.move(300, 200);
    await page.mouse.down();

    for (let i = 1; i <= 30; i++) {
      await page.mouse.move(300 + i * 13, 200 + 120 * Math.sin(i / 4) + i * 5);
    }

    const drawn = await page.screenshot();
    await page.mouse.up();
    expect(await unsaved()).toBe(0);
    expect(await difference(page, empty, drawn)).toBeGreaterThan(1000);
    expect(await difference(page, drawn, await page.screenshot())).toBeLessThan(20);

    await page.evaluate(() => window.drawing.tool("ellipse"));
    await page.locator("svg").focus();
    await page.keyboard.press("Enter");

    for (const key of ["Left", "Left", "Left", "Left", "Down", "Down"]) {
      await page.keyboard.press(`Shift+Arrow${key}`);
    }

    await page.evaluate(() => window.drawing.zoom(1.9));
    const zoomed = await page.screenshot();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => window.edits.length)).toBe(2);
    expect(await difference(page, zoomed, await page.screenshot())).toBeLessThan(20);

    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    expect(await unsaved()).toBe(0);
  } finally {
    await browser.close();
  }
});

test("a stroke under way stays sharp when the drawing changes its size", async () => {
  const browser = await launchBrowser();

  try {
    for (const density of [1, 2]) {
      const page = await openSurface(browser, undefined, density);
      await page.setViewportSize({ width: 900, height: 600 });
      await drawByKeyboard(page);
      const viewBox = () => page.locator("svg").getAttribute("viewBox");
      const before = await viewBox();
      await page.setViewportSize({ width: 600, height: 900 });
      await expect.poll(viewBox).not.toBe(before);
      const live = await page.screenshot();
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => window.edits.length)).toBe(1);
      const blurred = await difference(page, live, await page.screenshot());
      expect(blurred, `at density ${density}`).toBeLessThan(20);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test.runIf(browserName() === "chromium")(
  "a new stroke and the next step of one are sharp after only the pixel density changes",
  async () => {
    const browser = await launchBrowser();

    try {
      const page = await openSurface(browser);
      const session = await page.context().newCDPSession(page);

      const setDensity = (deviceScaleFactor: number) =>
        session.send("Emulation.setDeviceMetricsOverride", {
          ...{ width: 1000, height: 600, mobile: false },
          deviceScaleFactor,
        });

      const shoot = async () => {
        const { data } = await session.send("Page.captureScreenshot");

        return Buffer.from(data, "base64");
      };

      const scale = () =>
        page.locator("svg > g > g[style]:not([data-mark])").evaluate((group: SVGGElement) => {
          return group.transform.baseVal.getItem(1).matrix.a;
        });

      await setDensity(2);
      expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
      await drawByKeyboard(page);
      expect(await scale()).toBeCloseTo(1 / 2);
      const live = await shoot();
      await page.keyboard.press("Enter");
      expect(await difference(page, live, await shoot())).toBeLessThan(20);
      await page.keyboard.press("Enter");
      await setDensity(3);
      await page.keyboard.press("Shift+ArrowLeft");
      expect(await scale()).toBeCloseTo(1 / 3);
    } finally {
      await browser.close();
    }
  },
);
