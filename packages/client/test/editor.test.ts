import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "vite-plus/test";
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
