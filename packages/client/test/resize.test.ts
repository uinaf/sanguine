import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../../tools/launch.ts";
import type { Mark, surface } from "@sanguine.build/client/editor";

const entry = import.meta.resolve("@sanguine.build/client/editor");

const box = "M-100 -50H100V50H-100Z";
const ellipse = "M-100 0.1a100 50.05 0 0 0 200 0a100 50.05 0 0 0 -200 0Z";
const art = `<path d="${box}" stroke="white" fill="none"></path>`;

type Saved = { id: string | null; ink: string };

declare global {
  interface Window {
    board: {
      drawing: ReturnType<typeof surface>;
      marks: Array<Mark>;
      saved: Array<Saved>;
      drags: Array<ReadonlyArray<string>>;
      /** Shows what another page made of a mark. No ink erases it. */
      change: (id: string, ink: string) => void;
    };
  }
}

const inkOf = (d: string, more: object = {}) =>
  JSON.stringify({ d, x: 0, y: 0, width: 4, color: "white", ...more });

async function withMarks(
  inks: ReadonlyArray<string>,
  run: (page: Page, browser: string) => Promise<void>,
): Promise<void> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch: true });
    await page.route("https://sanguine.build/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<body style="margin:0;background:#090909"><svg style="width:100vw;height:100vh;display:block"></svg>
            <script type="importmap">{"imports":{"valibot":"/valibot"}}</script>
            <script type="module">import {surface} from "/editor.ts"; window.surface = surface;</script>`,
        });
      } else if (path === "/valibot") {
        await route.fulfill({
          contentType: "text/javascript",
          path: new URL(import.meta.resolve("valibot")).pathname,
        });
      } else {
        await route.fulfill({
          contentType: "text/javascript",
          body: stripTypeScriptTypes(await readFile(new URL(`.${path}`, entry), "utf8")),
        });
      }
    });
    await page.goto("https://sanguine.build/");
    await page.evaluate(
      ([given, protectedArt]) => {
        const svg = document.querySelector("svg")!;
        const saved: Array<Saved> = [];
        const drags: Array<ReadonlyArray<string>> = [];
        const marks = given.map((ink, i) => ({ id: String(i), writer: "You", ink }));

        const change = (id: string, ink: string) => {
          const at = marks.findIndex((mark) => mark.id === id);
          marks.splice(at, 1, ...(ink ? [{ id, writer: "You", ink }] : []));
          drawing.render(marks);
        };

        const drawing = window.surface(svg, {
          drag(ids) {
            drags.push(ids);
          },
          addAll(inks) {
            const added = inks.map((ink, at) => ({
              id: String(marks.length + at),
              writer: "You",
              ink,
            }));

            marks.push(...added);
            drawing.render(marks);

            return added.map(({ id }) => id);
          },
          save(id, ink) {
            saved.push({ id, ink });

            if (id !== null) {
              change(id, ink);
            }
          },
          select() {},
          zoom() {},
        });

        const origin = document.createElementNS("http://www.w3.org/2000/svg", "g");
        origin.id = "origin";
        origin.setAttribute("pointer-events", "none");
        origin.innerHTML = protectedArt;
        svg.prepend(origin);
        drawing.render(marks);
        window.board = { drawing, marks, saved, change, drags };
      },
      [inks, art] as const,
    );
    await run(page, browser.browserType().name());
    expect(await page.locator("#origin").evaluate((node) => node.innerHTML)).toBe(art);
  } finally {
    await browser.close();
  }
}

type SavedInk = { d: string; x: number; y: number; width: number; color: string };

const saves = async (page: Page) => {
  const all = await page.evaluate(() => window.board.saved.splice(0));

  return all.map(({ id, ink }) => {
    const parsed: SavedInk = JSON.parse(ink);

    return { id, ink: parsed };
  });
};

const shown = (page: Page, id = "0") =>
  page.locator(`[data-mark="${id}"] > [data-ink]`).getAttribute("d");

const select = async (page: Page, id = "0") => {
  await page.locator(`[data-mark="${id}"]`).focus();
  await page.keyboard.press("Enter");
};

const handle = (page: Page, corner: string) =>
  page.locator(`[data-corner="${corner}"]`).evaluate((node: SVGPathElement) => {
    const { x, y } = node.getPointAtLength(0).matrixTransform(node.getScreenCTM()!);

    return { x, y };
  });

async function pull(page: Page, corner: string, x: number, y: number) {
  const from = await handle(page, corner);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + x, from.y + y, { steps: 3 });
}

const corners = [
  { corner: "right bottom", by: { x: 40, y: 20 }, box: "M-100 -50H140V70H-100Z" },
  { corner: "left top", by: { x: -40, y: -20 }, box: "M-140 -70H100V50H-140Z" },
  { corner: "right top", by: { x: 40, y: -20 }, box: "M-100 -70H140V50H-100Z" },
  { corner: "left bottom", by: { x: -40, y: 20 }, box: "M-140 -50H100V70H-140Z" },
] as const;

test("a resize sends no drag and saves no part of another person's move", async () => {
  await withMarks([inkOf(box)], async (page) => {
    const where = () => page.locator("[data-mark]").getAttribute("transform");

    await select(page);
    await pull(page, "right bottom", 40, 20);
    await page.evaluate(() => window.board.drawing.drags(new Map([["0", { x: 60, y: 30 }]])));
    expect(await where()).toBe("translate(0 0)");
    expect(await shown(page)).toBe("M-100 -50H140V70H-100Z");

    await page.mouse.up();
    expect(await page.evaluate(() => window.board.drags)).toEqual([]);
    expect(await saves(page)).toEqual([
      { id: "0", ink: { x: 0, y: 0, width: 4, color: "white", d: "M-100 -50H140V70H-100Z" } },
    ]);
    expect(await where()).toBe("translate(60 30)");
    await page.evaluate(() => window.board.drawing.drags(new Map()));
    expect(await where()).toBe("translate(0 0)");
  });
});

test("committing a resize before rollback keeps the visible corner and saves it only once", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    await pull(page, "left top", -40, -20);
    await page.evaluate(() => window.board.drawing.commitMove());
    await page.mouse.move(280, 150);
    await page.mouse.up();
    expect(await saves(page), "the corner that was on screen").toEqual([
      { id: "0", ink: { x: 0, y: 0, width: 4, color: "white", d: "M-140 -70H100V50H-140Z" } },
    ]);
    expect(await page.evaluate(() => window.board.drags)).toEqual([]);
  });
});

async function pressBesidePreview(page: Page, resize: boolean) {
  await page.addStyleTag({
    content: "[data-mark] > path:not([data-ink]) { pointer-events: none }",
  });
  const mark = page.locator("[data-mark]");
  await page.mouse.click(610, 300);
  expect(await mark.getAttribute("aria-pressed")).toBe("true");

  if (resize) {
    await page.keyboard.down("Alt");
  }

  await page.keyboard.down("Shift");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.down("ArrowRight");
  await page.keyboard.up("Shift");

  if (resize) {
    await page.keyboard.up("Alt");
  }

  const edge = await mark.locator("[data-ink]").evaluate(
    (path: SVGPathElement, width) => {
      const { x, y } = path.getPointAtLength(width + 50).matrixTransform(path.getScreenCTM()!);

      return { x, y };
    },
    resize ? 220 : 200,
  );

  expect(edge.x).toBeCloseTo(620);
  expect(edge.y).toBeCloseTo(300);
  expect(await saves(page)).toEqual([]);
  await page.mouse.click(630, 300);
  await page.keyboard.up("ArrowRight");
  expect(await mark.getAttribute("aria-pressed")).toBe("true");
  expect(await saves(page)).toHaveLength(1);
  await page.mouse.click(633, 300);
  expect(await mark.getAttribute("aria-pressed")).toBe("false");
}

test("a press beside a held move finds the box at its visible position", async () => {
  await withMarks([inkOf(box)], (page) => pressBesidePreview(page, false));
});

test("a press beside a held resize finds the box at its visible width", async () => {
  await withMarks([inkOf(box)], (page) => pressBesidePreview(page, true));
});

test("a copy during a held resize keeps the shape on the screen", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.down("ArrowRight");
    await page.keyboard.down("ArrowRight");
    await page.keyboard.up("Alt");

    const resized = "M-100 -50H102V50H-100Z";
    expect(await shown(page)).toBe(resized);
    expect(await saves(page)).toEqual([]);
    await page.keyboard.press("d");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("Control");
    expect(await shown(page)).toBe(resized);
    expect(await shown(page, "1")).toBe(resized);

    const copy = page.locator('[data-mark="1"]');
    expect(await copy.getAttribute("transform")).toBe("translate(16 16)");
    expect(await copy.getAttribute("aria-pressed")).toBe("true");
    expect(await copy.locator("[data-corner]").count()).toBe(4);
    expect(await saves(page)).toHaveLength(1);
  });
});

test("a new stroke leaves the handles of a selected shape alone", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    expect(await page.locator("[data-corner]").count()).toBe(4);

    const changes = await page.evaluate((ink) => {
      const { drawing, marks } = window.board;
      const observer = new MutationObserver(() => {});
      observer.observe(document.querySelector("[data-mark]")!, {
        attributes: true,
        childList: true,
        subtree: true,
      });
      drawing.render(marks);
      drawing.render([...marks, { id: "1", ink, writer: "Ben" }]);
      const count = observer.takeRecords().length;
      observer.disconnect();

      return count;
    }, inkOf("M300 0L320 20"));

    expect(await page.locator("[data-mark]").count()).toBe(2);
    expect(changes).toBe(0);
  });
});

test("a corner in a shadow root resizes the box without moving it", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await page.evaluate(() => {
      const host = document.createElement("div");
      document.body.append(host);
      const root = host.attachShadow({ mode: "open" });
      root.append(document.querySelector("svg")!);
    });

    await select(page);
    await pull(page, "right bottom", 40, 20);
    await page.mouse.up();
    expect(await shown(page)).toBe("M-100 -50H140V70H-100Z");
    expect(await page.locator("[data-mark]").getAttribute("transform")).toBe("translate(0 0)");
    expect(await saves(page)).toHaveLength(1);
  });
});

test("each corner of a rectangle moves alone, and the rest of its ink stays", async () => {
  await withMarks([inkOf(box, { x: 30, y: -20, width: 7, color: "red" })], async (page) => {
    await select(page);

    for (const { corner, by, box: expected } of corners) {
      await pull(page, corner, by.x, by.y);
      expect.soft(await shown(page)).toBe(expected);
      expect.soft(await saves(page)).toEqual([]);
      await page.mouse.up();
      expect
        .soft(await saves(page))
        .toEqual([{ id: "0", ink: { d: expected, x: 30, y: -20, width: 7, color: "red" } }]);
      await page.evaluate(
        ([d]) => {
          const { ink } = window.board.marks[0]!;
          window.board.change("0", JSON.stringify({ ...JSON.parse(ink), d }));
        },
        [box],
      );
    }
  });
});

const twentieths = (n: number) => Math.round(n * 20);

function edges(d: string) {
  const [x = 0, y = 0, rx = 0, ry = 0] = (d.match(/[-\d.]+/gu) ?? []).map(Number);

  return {
    left: twentieths(x),
    right: twentieths(x + 2 * rx),
    top: twentieths(y - ry),
    bottom: twentieths(y + ry),
  };
}

test("the opposite corner of an ellipse stays exactly, also between two stored steps", async () => {
  await withMarks([inkOf(ellipse)], async (page) => {
    const before = edges(ellipse);
    expect(before).toEqual({ left: -2000, right: 2000, top: -999, bottom: 1003 });
    await page.evaluate(() => window.board.drawing.zoom(2));
    await select(page);

    for (const { side, end, otherSide, otherEnd, x, y } of [
      { side: "right", end: "bottom", otherSide: "left", otherEnd: "top", x: 33, y: 17 },
      { side: "left", end: "top", otherSide: "right", otherEnd: "bottom", x: -21, y: 13 },
      { side: "right", end: "top", otherSide: "left", otherEnd: "bottom", x: -45, y: -19 },
      { side: "left", end: "bottom", otherSide: "right", otherEnd: "top", x: 11, y: 23 },
    ] as const) {
      await pull(page, `${side} ${end}`, x, y);
      await page.mouse.up();
      const [saved] = await saves(page);
      const after = edges(saved?.ink.d ?? "");
      expect.soft(after[otherSide]).toBe(before[otherSide]);
      expect.soft(after[otherEnd]).toBe(before[otherEnd]);
      expect.soft(Math.abs(after[side] - before[side] - x * 10)).toBeLessThanOrEqual(1);
      expect.soft(Math.abs(after[end] - before[end] - y * 10)).toBeLessThanOrEqual(2);
      await page.evaluate((ink) => window.board.change("0", ink), inkOf(ellipse));
    }
  });
});

test("the right edge of an ellipse stays put when the left edge lands between tenths", async () => {
  await withMarks([inkOf(ellipse)], async (page) => {
    await page.evaluate(() => window.board.drawing.zoom(4));
    await select(page);

    for (const x of [21, -21]) {
      await pull(page, "left top", x, 0);
      await page.mouse.up();
      const [saved] = await saves(page);
      const after = edges(saved?.ink.d ?? "");
      expect.soft(after.right, `right edge after ${x} pixels`).toBe(edges(ellipse).right);
      expect.soft(Math.abs(after.left - edges(ellipse).left - x * 5)).toBeLessThanOrEqual(1);
      await page.evaluate((ink) => window.board.change("0", ink), inkOf(ellipse));
    }
  });
});

test("the opposite corner stays on the screen after a pan and at any zoom", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await page.evaluate(() => window.board.drawing.tool("hand"));
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(437, 277);
    await page.mouse.up();
    await page.evaluate(() => window.board.drawing.tool("select"));
    await select(page);

    const matrix = () =>
      page.locator('[data-mark="0"]').evaluate((node: SVGGElement) => {
        const { a, e, f } = node.getScreenCTM()!;

        return { a, e, f };
      });

    for (const [factor, deltaX, deltaY] of [
      [2, 60, -30],
      [0.25, 40, 24],
    ] as const) {
      await page.evaluate((by) => {
        window.board.drawing.zoom(by);
        window.board.change("0", window.board.marks[0]!.ink);
      }, factor);
      const view = await matrix();

      const size = await page
        .locator("[data-corner]")
        .first()
        .evaluate((node: SVGPathElement) => getComputedStyle(node).strokeWidth);

      expect.soft(size).toBe("20px");
      await pull(page, "right bottom", deltaX, deltaY);
      await page.mouse.up();
      const [saved] = await saves(page);
      const [right, bottom] = [100 + deltaX / view.a, 50 + deltaY / view.a];
      expect.soft(saved?.ink.d).toBe(`M-100 -50H${right}V${bottom}H-100Z`);
      expect.soft(await matrix()).toEqual(view);
      await page.evaluate((ink) => window.board.change("0", ink), inkOf(box));
    }
  });
});

test("a corner that crosses the other one turns the shape over, and never makes it flat", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    await pull(page, "right bottom", -260, -100);
    expect(await shown(page)).toBe("M-100 -50H-160V-49H-100Z");
    await page.mouse.up();
    expect(await saves(page)).toHaveLength(1);
    expect(await page.locator("[data-corner]").count()).toBe(0);

    await page.evaluate((ink) => window.board.change("0", ink), inkOf(box));
    await pull(page, "left top", 0, 0);
    await page.mouse.up();
    expect(await saves(page)).toEqual([]);
  });
});

test("Escape, a lost pointer, a second finger and another tool give a resize up", async () => {
  await withMarks([inkOf(box)], async (page, browser) => {
    for (const giveUp of [
      () => page.keyboard.press("Escape"),
      () =>
        page.evaluate(() =>
          document
            .querySelector("svg")!
            .dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 })),
        ),
      () =>
        page.evaluate(() => {
          window.board.drawing.tool("pen");
          window.board.drawing.tool("select");
        }),
    ]) {
      await select(page);
      await pull(page, "right bottom", 40, 20);
      expect.soft(await shown(page)).toBe("M-100 -50H140V70H-100Z");
      await giveUp();
      expect.soft(await shown(page)).toBe(box);
      await page.mouse.move(700, 500);
      await page.mouse.up();
      expect.soft(await saves(page)).toEqual([]);
    }

    if (browser === "chromium") {
      const session = await page.context().newCDPSession(page);

      const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: Array<[number, number]>) =>
        session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: at.map(([x, y], id) => ({ x, y, id })),
        });

      await select(page);
      const { x, y } = await handle(page, "right bottom");
      await touch("touchStart", [[x, y]]);
      await touch("touchMove", [[x + 40, y + 20]]);
      expect.soft(await shown(page)).toBe("M-100 -50H140V70H-100Z");
      await touch("touchStart", [
        [x + 40, y + 20],
        [300, 200],
      ]);
      expect.soft(await shown(page)).toBe(box);
      await touch("touchEnd", []);
      expect.soft(await saves(page)).toEqual([]);
    }
  });
});

test("a resize goes on from what another page made of the shape", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    await pull(page, "right bottom", 40, 20);
    const theirs = { x: 10, width: 9, color: "red" };
    await page.evaluate(
      (ink) => window.board.change("0", ink),
      inkOf("M-200 -80H100V50H-200Z", theirs),
    );
    expect.soft(await shown(page)).toBe("M-200 -80H140V70H-200Z");
    await page.mouse.up();
    expect
      .soft(await saves(page))
      .toEqual([{ id: "0", ink: { d: "M-200 -80H140V70H-200Z", y: 0, ...theirs } }]);
  });
});

test("a shape that another page erases or turns into a line is not saved again", async () => {
  await withMarks([inkOf(box), inkOf(box, { y: 150 })], async (page) => {
    await select(page);
    await pull(page, "right bottom", 40, 20);
    await page.evaluate(() => window.board.change("0", ""));
    await page.mouse.move(800, 500);
    await page.mouse.up();
    expect.soft(await saves(page)).toEqual([]);
    expect.soft(await page.locator("[data-corner]").count()).toBe(0);

    await select(page, "1");
    await pull(page, "right top", 40, -20);
    await page.evaluate((ink) => window.board.change("1", ink), inkOf("M0 0L50 50"));
    await page.mouse.move(800, 200);
    expect.soft(await shown(page, "1")).toBe("M0 0L50 50");
    await page.mouse.up();
    expect.soft(await saves(page)).toEqual([]);
    expect.soft(await page.locator("[data-corner]").count()).toBe(0);
  });
});

test("Alt and the arrow keys resize a shape with one save, and still move a line", async () => {
  await withMarks([inkOf(box), inkOf("M-100 0H100", { y: 150 })], async (page) => {
    await select(page);
    await page.keyboard.down("Alt");
    await page.keyboard.down("ArrowRight");
    await page.keyboard.down("ArrowRight");
    await page.keyboard.down("Shift");
    await page.keyboard.down("ArrowDown");
    expect.soft(await shown(page)).toBe("M-100 -50H102V60H-100Z");
    expect.soft(await saves(page)).toEqual([]);
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("Shift");
    await page.keyboard.up("Alt");
    expect
      .soft(await saves(page))
      .toEqual([
        { id: "0", ink: { d: "M-100 -50H102V60H-100Z", x: 0, y: 0, width: 4, color: "white" } },
      ]);

    await page.keyboard.down("Alt");
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.up("Alt");
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.up("ArrowLeft");
    expect.soft((await saves(page)).map(({ ink }) => [ink.d, ink.x])).toEqual([
      ["M-100 -50H101V60H-100Z", 0],
      ["M-100 -50H101V60H-100Z", -1],
    ]);

    await page.keyboard.press("Alt+ArrowRight");
    await page.keyboard.down("Alt");
    await page.keyboard.down("ArrowRight");
    await page.keyboard.press("Escape");
    await page.keyboard.up("ArrowRight");
    await page.keyboard.up("Alt");
    expect.soft(await saves(page)).toHaveLength(1);
    expect.soft(await shown(page)).toBe("M-100 -50H102V60H-100Z");

    await select(page, "1");
    await page.keyboard.press("Alt+ArrowRight");
    expect
      .soft((await saves(page)).map(({ id, ink }) => [id, ink.d, ink.x]))
      .toEqual([["1", "M-100 0H100", 1]]);
  });
});

test("a held Alt+Left stays with the drawing after another person erases the shape", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await page.evaluate(() => {
      const { dataset } = document.body;

      document.addEventListener("keydown", (event) => {
        if (event.key === "ArrowLeft") {
          const who = event.defaultPrevented ? "editor" : "browser";
          dataset["left"] = `${dataset["left"] ?? ""}${who} `;
          event.preventDefault();
        }
      });
    });

    await select(page);
    await page.keyboard.down("Alt");
    await page.keyboard.down("ArrowLeft");
    expect(await shown(page)).toBe("M-100 -50H99V50H-100Z");
    await page.evaluate(() => window.board.change("0", ""));
    expect(await page.locator("[data-mark]").count()).toBe(0);
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.up("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.up("Alt");

    expect(await page.locator("body").getAttribute("data-left")).toBe("editor editor browser ");
    expect(await saves(page)).toEqual([]);
  });
});

const handles = (page: Page) => page.locator("[data-corner]").count();

test("only one selected box or ellipse of the tools has handles", async () => {
  const others = [
    "M-100 0L100 50",
    "M-100 -50L100 50M84 40L100 50L82 53",
    "M-100 -50H100V50H-99Z",
    "M-100 -50H100V50H-100",
    "M-100 -50h200v100h-200z",
    "M-100.05 -50H100V50H-100.05Z",
    "M-100 0a100 50 0 0 1 200 0a100 50 0 0 1 -200 0Z",
    "M-100 0a100 50 0 0 0 200 0a90 50 0 0 0 -200 0Z",
    `${box}M0 0L5 5`,
  ];

  await withMarks(
    [box, ellipse, ...others].map((d) => inkOf(d)),
    async (page) => {
      for (const at of [0, 1]) {
        await select(page, String(at));
        expect.soft(await handles(page)).toBe(4);
      }

      for (const at of others.keys()) {
        await select(page, String(at + 2));
        expect.soft(await handles(page), others[at]).toBe(0);
      }

      await select(page);
      await page.locator('[data-mark="1"]').focus();
      await page.keyboard.press("Shift+Enter");
      expect.soft(await handles(page)).toBe(0);
      await page.keyboard.press("Shift+Enter");
      expect.soft(await handles(page)).toBe(4);
      await page.evaluate(() => window.board.drawing.tool("hand"));
      expect.soft(await handles(page)).toBe(0);
    },
  );
});

test("another tool, a drag of an edge and a small shape do not resize", async () => {
  await withMarks([inkOf(box)], async (page) => {
    await select(page);
    const { x, y } = await handle(page, "right bottom");
    await page.evaluate(() => window.board.drawing.tool("box"));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20);
    await page.mouse.up();
    expect.soft((await saves(page)).map(({ id }) => id)).toEqual([null]);

    await page.evaluate(() => window.board.drawing.tool("select"));
    await select(page);
    await page.mouse.move(500, 350);
    await page.mouse.down();
    await page.mouse.move(520, 360);
    await page.mouse.up();
    expect
      .soft((await saves(page)).map(({ ink }) => ink))
      .toEqual([{ d: box, x: 20, y: 10, width: 4, color: "white" }]);

    await page.evaluate(() => window.board.drawing.zoom(0.2));
    await expect.poll(() => handles(page)).toBe(0);
    await page.evaluate(() => window.board.drawing.fit());
    await expect.poll(() => handles(page)).toBe(4);
  });
});

test("the ink from before a resize brings back the very same shape", async () => {
  await withMarks([inkOf(ellipse, { x: 0.123456789 })], async (page) => {
    const before = await page.evaluate(() => window.board.marks[0]!.ink);
    await select(page);
    await pull(page, "left top", -30, -30);
    await page.mouse.up();
    expect(await saves(page)).toHaveLength(1);
    await page.evaluate((ink) => window.board.change("0", ink), before);
    expect(await shown(page)).toBe(ellipse);
    expect(await handles(page)).toBe(4);
  });
});

test("a hand that slips in a click on a corner resizes nothing at any zoom", async () => {
  await withMarks([inkOf(box)], async (page) => {
    for (const by of [1, 4, 1 / 8]) {
      await page.evaluate((factor) => window.board.drawing.zoom(factor), by);
      await select(page);
      await pull(page, "right bottom", 2, 2);
      expect(await shown(page)).toBe(box);
      await page.mouse.up();
      expect(await saves(page)).toEqual([]);

      await pull(page, "right bottom", 4, 4);
      expect(await shown(page), "a small resize counts").not.toBe(box);
      await page.keyboard.press("Escape");
      await page.mouse.up();
      expect(await shown(page)).toBe(box);
    }
  });
});
