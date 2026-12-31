import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../../tools/launch.ts";
import type { Mark, Point, surface } from "@sanguine.build/client/editor";
import { countWork } from "./work.ts";

const entry = import.meta.resolve("@sanguine.build/client/editor");

type Heard =
  | readonly ["drag", ReadonlyArray<string>, Point | null]
  | readonly ["save", ...ReadonlyArray<readonly [string | null, number, number]>]
  | readonly ["returned"];

declare global {
  interface Window {
    dragging: {
      drawing: ReturnType<typeof surface>;
      marks: Array<Mark>;
      heard: Array<Heard>;
      /** What the app does in `save` and `saveAll`, in place of accepting the change. */
      answer: (() => void) | undefined;
      whenDragged: (() => void) | undefined;
      pointer: number;
      line: (x: number, y: number) => string;
      /** Moves one mark to a new place, as a save of someone else. */
      place: (id: string, x: number, y: number) => void;
    };
  }
}

async function withLines(run: (page: Page) => Promise<void>): Promise<void> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
    await page.route("https://sanguine.build/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<body style="margin:0"><svg style="width:100vw;height:100vh;display:block"></svg>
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
    await page.evaluate(() => {
      const svg = document.querySelector("svg")!;
      const heard: Array<Heard> = [];

      const stroke = { d: "M-100 0H100", width: 4, color: "white" };
      const line = (x: number, y: number) => JSON.stringify({ ...stroke, x, y });

      function accept(changes: ReadonlyArray<{ id: string | null; ink: string }>) {
        heard.push([
          "save",
          ...changes.map(({ id, ink }) => {
            const { x, y }: Point = JSON.parse(ink);

            return [id, x, y] as const;
          }),
        ]);

        if (rig.answer) {
          rig.answer();
        } else {
          const inks = new Map(changes.map(({ id, ink }) => [id, ink]));
          rig.marks = rig.marks.map((mark) => ({ ...mark, ink: inks.get(mark.id) ?? mark.ink }));
          rig.drawing.render(rig.marks);
        }

        heard.push(["returned"]);
      }

      const rig: Window["dragging"] = {
        heard,
        answer: undefined,
        whenDragged: undefined,
        pointer: -1,
        line,
        marks: ["a", "b", "c"].map((id, i) => ({ id, writer: "You", ink: line(0, i * 100 - 100) })),
        place(id, x, y) {
          rig.marks = rig.marks.map((mark) =>
            mark.id === id ? { ...mark, ink: line(x, y) } : mark,
          );
          rig.drawing.render(rig.marks);
        },
        drawing: window.surface(svg, {
          save: (id, ink) => accept([{ id, ink }]),
          saveAll: accept,
          addAll(inks) {
            const added = inks.map((ink, i) => ({ id: `copy${i}`, writer: "You", ink }));
            rig.marks = [...rig.marks, ...added];
            rig.drawing.render(rig.marks);

            return added.map(({ id }) => id);
          },
          select() {},
          zoom() {},
          drag(ids, by) {
            heard.push(["drag", ids, by]);
            rig.whenDragged?.();
          },
        }),
      };

      window.dragging = rig;
      svg.addEventListener("pointerdown", (event) => (rig.pointer = event.pointerId));
      rig.drawing.render(rig.marks);
    });

    await run(page);
  } finally {
    await browser.close();
  }
}

const heard = (page: Page) => page.evaluate(() => window.dragging.heard.splice(0));

const drags = (page: Page, next: Record<string, Point>) =>
  page.evaluate((by) => window.dragging.drawing.drags(new Map(Object.entries(by))), next);

const places = (page: Page) =>
  page
    .locator("[data-mark]")
    .evaluateAll((nodes) =>
      Object.fromEntries(
        nodes.map((node): [string, string] => [
          node.getAttribute("data-mark")!,
          (node.getAttribute("transform") ?? "").replace(/^translate\((.*)\)$/u, "$1"),
        ]),
      ),
    );

const pressed = (page: Page) =>
  page
    .locator('[data-mark][aria-pressed="true"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark")));

const rest = { a: "0 -100", b: "0 0", c: "0 100" };

async function selectFirstTwo(page: Page) {
  await page.mouse.move(350, 150);
  await page.mouse.down();
  await page.mouse.move(650, 350);
  await page.mouse.up();
  expect(await pressed(page)).toEqual(["a", "b"]);
}

test("a drag tells how far the whole group is from its start, and ends after the save returned", async () => {
  await withLines(async (page) => {
    await selectFirstTwo(page);
    await page.mouse.click(700, 500);
    expect(await heard(page)).toEqual([]);

    await selectFirstTwo(page);
    await page.mouse.move(500, 200);
    await page.mouse.down();
    expect(await heard(page)).toEqual([]);
    await page.mouse.move(501, 200);
    expect(await heard(page), "one pixel is a slip").toEqual([]);
    await page.mouse.move(520, 230);
    await page.mouse.move(510, 190);
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["a", "b"], { x: 20, y: 30 }],
      ["drag", ["a", "b"], { x: 10, y: -10 }],
      ["save", ["a", 10, -110], ["b", 10, -10]],
      ["returned"],
      ["drag", ["a", "b"], null],
    ]);
    expect(await places(page)).toEqual({ ...rest, a: "10 -110", b: "10 -10" });

    await page.evaluate(() => window.dragging.drawing.zoom(2));
    await page.mouse.move(500, 500);
    await page.mouse.down();
    await page.mouse.move(540, 520);
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["c"], { x: 20, y: 10 }],
      ["save", ["c", 20, 110]],
      ["returned"],
      ["drag", ["c"], null],
    ]);
  });
});

test("a group drag keeps moving the strokes left after a peer erases one", async () => {
  await withLines(async (page) => {
    await selectFirstTwo(page);
    await page.mouse.move(500, 200);
    await page.mouse.down();
    await page.mouse.move(520, 200);
    expect(await heard(page)).toEqual([["drag", ["a", "b"], { x: 20, y: 0 }]]);

    await page.evaluate(() => {
      const rig = window.dragging;
      rig.marks = rig.marks.map((mark) => (mark.id === "a" ? { ...mark, ink: "" } : mark));
      rig.drawing.render(rig.marks);
    });
    await page.mouse.move(530, 210);
    expect(await places(page)).toEqual({ b: "30 10", c: rest.c });
    expect(await heard(page), "the peer still sees b move").toEqual([
      ["drag", ["b"], { x: 30, y: 10 }],
    ]);

    await page.evaluate(() => window.dragging.place("a", 44, -100));
    await page.mouse.move(555, 220);
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["b"], { x: 55, y: 20 }],
      ["save", ["b", 55, 20]],
      ["returned"],
      ["drag", ["b"], null],
    ]);
    expect(await places(page)).toEqual({ ...rest, a: "44 -100", b: "55 20" });
  });
});

test("a drag loses its last stroke before the drop", async () => {
  await withLines(async (page) => {
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(510, 300);
    await page.evaluate(() => {
      const rig = window.dragging;
      rig.marks = rig.marks.filter(({ id }) => id !== "b");
      rig.drawing.render(rig.marks);
    });
    await page.mouse.move(530, 300);
    await page.mouse.up();
    expect(await heard(page), "no more movements and no save").toEqual([
      ["drag", ["b"], { x: 10, y: 0 }],
      ["drag", ["b"], null],
    ]);
  });
});

test("a click, a held arrow and a drag back to its start save no drag", async () => {
  await withLines(async (page) => {
    await page.mouse.click(500, 300);
    expect(await heard(page)).toEqual([]);
    await page.keyboard.press("ArrowRight");
    expect(await heard(page)).toEqual([["save", ["b", 1, 0]], ["returned"]]);

    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(530, 300);
    await page.mouse.move(500, 300);
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["b"], { x: 30, y: 0 }],
      ["drag", ["b"], { x: 0, y: 0 }],
      ["drag", ["b"], null],
    ]);
  });
});

const endings: ReadonlyArray<readonly [string, (page: Page) => Promise<void>]> = [
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["another tool", (page) => page.evaluate(() => window.dragging.drawing.tool("pen"))],
  ["dispose", (page) => page.evaluate(() => window.dragging.drawing.dispose())],
  ...(["pointercancel", "lostpointercapture"] as const).map(
    (type) =>
      [
        type,
        (page: Page) =>
          page.evaluate((name) => {
            const { pointer: pointerId } = window.dragging;
            document.querySelector("svg")!.dispatchEvent(new PointerEvent(name, { pointerId }));
          }, type),
      ] as const,
  ),
  [
    "a second finger",
    (page) =>
      page.evaluate(() => {
        const svg = document.querySelector("svg")!;
        svg.setPointerCapture = () => {};

        svg.dispatchEvent(
          new PointerEvent("pointerdown", {
            pointerId: window.dragging.pointer + 1,
            clientX: 700,
            clientY: 500,
          }),
        );
      }),
  ],
];

for (const [name, end] of endings) {
  test(`${name} gives up a drag: it ends once, saves nothing and puts the marks back`, async () => {
    await withLines(async (page) => {
      await selectFirstTwo(page);
      await page.mouse.move(500, 200);
      await page.mouse.down();
      await page.mouse.move(540, 200);
      expect(await places(page)).toEqual({ ...rest, a: "40 -100", b: "40 0" });
      await end(page);
      expect(await places(page)).toEqual(rest);
      await page.mouse.move(560, 200);
      await page.mouse.up();
      expect(await heard(page)).toEqual([
        ["drag", ["a", "b"], { x: 40, y: 0 }],
        ["drag", ["a", "b"], null],
      ]);
      expect(await places(page)).toEqual(rest);
    });
  });
}

test("committing a live drag before rollback ends it only after the group save returns", async () => {
  await withLines(async (page) => {
    await selectFirstTwo(page);
    await page.mouse.move(500, 200);
    await page.mouse.down();
    await page.mouse.move(520, 230);
    await page.evaluate(() => window.dragging.drawing.commitMove());
    await page.mouse.move(550, 260);
    await page.mouse.up();
    expect(await heard(page), "save before ending the drag").toEqual([
      ["drag", ["a", "b"], { x: 20, y: 30 }],
      ["save", ["a", 20, -70], ["b", 20, 30]],
      ["returned"],
      ["drag", ["a", "b"], null],
    ]);
    expect(await places(page)).toEqual({ ...rest, a: "20 -70", b: "20 30" });
  });
});

test("a drag ends once and last when the app refuses, throws or disposes in the save", async () => {
  for (const answer of ["refuse", "throw", "dispose"] as const) {
    await withLines(async (page) => {
      const errors: Array<string> = [];
      page.on("pageerror", ({ message }) => errors.push(message));
      await page.evaluate((kind) => {
        window.dragging.answer = () => {
          if (kind === "throw") {
            throw new Error("No room for this edit");
          }

          if (kind === "dispose") {
            window.dragging.drawing.dispose();
          }
        };
      }, answer);
      await page.mouse.move(500, 300);
      await page.mouse.down();
      await page.mouse.move(540, 300);
      await page.mouse.up();
      expect(await heard(page), answer).toEqual([
        ["drag", ["b"], { x: 40, y: 0 }],
        ["save", ["b", 40, 0]],
        ...(answer === "throw" ? [] : [["returned"]]),
        ["drag", ["b"], null],
      ]);
      expect(await places(page), answer).toEqual(rest);
      expect(errors, answer).toEqual(answer === "throw" ? ["No room for this edit"] : []);
    });
  }
});

test("an app that disposes while it hears of a drag gets its end and no save", async () => {
  await withLines(async (page) => {
    await page.evaluate(() => {
      window.dragging.whenDragged = () => {
        window.dragging.whenDragged = undefined;
        window.dragging.drawing.dispose();
      };
    });
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(540, 300);
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["b"], { x: 40, y: 0 }],
      ["drag", ["b"], null],
    ]);
    expect(await places(page)).toEqual(rest);
  });
});

test("drags of others write one transform for each mark that moves, and nothing else", async () => {
  await withLines(async (page) => {
    const writes = await page.evaluate(() => {
      const { drawing, line } = window.dragging;
      const svg = document.querySelector("svg")!;

      drawing.render(
        Array.from({ length: 1000 }, (_, i) => ({ id: String(i), writer: "You", ink: line(0, i) })),
      );

      const marks = new Map<Node, Element>(
        Array.from(svg.querySelectorAll("[data-mark]"), (node) => [node, node]),
      );

      const observer = new MutationObserver(() => {});
      observer.observe(svg, { subtree: true, childList: true, attributes: true });

      function changed(next: ReadonlyMap<string, Point>) {
        drawing.drags(next);

        return observer
          .takeRecords()
          .map(({ target, type, attributeName }) => [
            marks.get(target)?.getAttribute("data-mark") ?? null,
            attributeName ?? type,
            marks.get(target)?.getAttribute("transform") ?? null,
          ]);
      }

      const kept = new Map([
        ["3", { x: 5, y: 0 }],
        ["7", { x: 5, y: 0 }],
        ["nowhere", { x: 5, y: 0 }],
      ]);

      const first = changed(kept);
      const same = changed(kept);
      kept.set("7", { x: 9, y: 1 });
      const one = changed(kept);
      const cleared = changed(new Map());

      return { first, same, one, cleared, again: changed(new Map()) };
    });

    expect(writes).toEqual({
      first: [
        ["3", "transform", "translate(5 3)"],
        ["7", "transform", "translate(5 7)"],
      ],
      same: [],
      one: [["7", "transform", "translate(9 8)"]],
      cleared: [
        ["3", "transform", "translate(0 3)"],
        ["7", "transform", "translate(0 7)"],
      ],
      again: [],
    });
  });
});

test("selecting and moving many strokes lays the drawing out once and repaints none of them", async () => {
  await withLines(async (page) => {
    await page.evaluate(() => {
      const rig = window.dragging;
      rig.marks = Array.from({ length: 200 }, (_, i) => ({
        ...{ id: String(i), writer: "You" },
        ink: rig.line(0, i - 100),
      }));
      rig.drawing.render(rig.marks);
    });
    await countWork(page, "svg");

    await page.mouse.move(350, 150);
    await page.mouse.down();
    await page.mouse.move(650, 450);
    await page.evaluate(() => takeWork());
    await page.mouse.up();
    expect(await pressed(page)).toHaveLength(200);
    expect((await page.evaluate(() => takeWork())).layouts, "select").toBeLessThanOrEqual(2);

    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(530, 300);
    await page.evaluate(() => takeWork());
    await page.mouse.up();
    const drop = await page.evaluate(() => takeWork());
    expect(await places(page)).toMatchObject({ 0: "30 -100", 199: "30 99" });
    expect(drop.layouts, "drop").toBeLessThanOrEqual(1);
    expect(drop.writes["d"] ?? 0, "no path is written again").toBe(0);
    expect(drop.writes["stroke"] ?? 0).toBe(0);
  });
});

test("drags of others keep the selection, the focus and the numbers", async () => {
  await withLines(async (page) => {
    await selectFirstTwo(page);
    await page.locator('[data-mark="b"]').focus();

    const state = () =>
      page.evaluate(() => ({
        focus: document.activeElement?.getAttribute("data-mark"),
        marks: Array.from(document.querySelectorAll("[data-mark]"), (node) => [
          node.getAttribute("aria-label"),
          node.getAttribute("aria-pressed"),
          node.querySelectorAll("rect").length,
        ]),
      }));

    const before = await state();
    expect(before).toEqual({
      focus: "b",
      marks: [
        ["Stroke 1, white, by You", "true", 1],
        ["Stroke 2, white, by You", "true", 1],
        ["Stroke 3, white, by You", "false", 0],
      ],
    });
    await drags(page, { a: { x: 30, y: 0 }, b: { x: 30, y: 0 } });
    expect(await places(page)).toEqual({ ...rest, a: "30 -100", b: "30 0" });
    expect(await state()).toEqual(before);
    await drags(page, {});
    expect(await state()).toEqual(before);
    expect(await heard(page)).toEqual([]);
  });
});

test("a drag of someone else starts from the latest ink, and its end leaves that ink", async () => {
  await withLines(async (page) => {
    await drags(page, { b: { x: 30, y: 5 }, late: { x: 7, y: 0 } });
    await page.evaluate(() => window.dragging.place("b", 200, 10));
    expect(await places(page)).toEqual({ ...rest, b: "230 15" });
    await page.evaluate(() => {
      const { drawing, marks } = window.dragging;
      drawing.render(marks.filter(({ id }) => id !== "b"));
      drawing.render([...marks, { ...marks[0]!, id: "late" }]);
    });
    expect(await places(page)).toEqual({ ...rest, b: "230 15", late: "7 -100" });
    await drags(page, {});
    expect(await places(page)).toEqual({ ...rest, b: "200 10", late: "0 -100" });
  });
});

test("the move of this person wins over a drag of someone else, and saves only itself", async () => {
  await withLines(async (page) => {
    await drags(page, { b: { x: 0, y: 40 } });
    await page.mouse.move(500, 340);
    await page.mouse.down();
    expect(await places(page)).toEqual({ ...rest, b: "0 40" });
    await page.mouse.move(520, 340);
    expect(await places(page)).toEqual({ ...rest, b: "20 0" });
    await drags(page, { b: { x: 0, y: 60 }, c: { x: 1, y: 0 } });
    expect(await places(page)).toEqual({ a: "0 -100", b: "20 0", c: "1 100" });
    await page.evaluate(() => window.dragging.place("b", 100, 0));
    expect(await places(page)).toEqual({ a: "0 -100", b: "120 0", c: "1 100" });
    await page.mouse.up();
    expect(await heard(page)).toEqual([
      ["drag", ["b"], { x: 20, y: 0 }],
      ["save", ["b", 120, 0]],
      ["returned"],
      ["drag", ["b"], null],
    ]);
    expect(await places(page)).toEqual({ a: "0 -100", b: "120 60", c: "1 100" });
    await drags(page, {});
    expect(await places(page)).toEqual({ ...rest, b: "120 0" });
  });
});

test("giving up a move shows the drag of someone else again, or the latest ink if it is over", async () => {
  await withLines(async (page) => {
    for (const [next, shown] of [
      [{ b: { x: 0, y: 40 } }, "0 40"],
      [{}, "0 0"],
    ] as const) {
      await drags(page, {});
      await page.mouse.move(500, 300);
      await page.mouse.down();
      await page.mouse.move(520, 300);
      await drags(page, { b: { x: 0, y: 20 } });
      await drags(page, next);
      expect(await places(page)).toEqual({ ...rest, b: "20 0" });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      expect(await places(page)).toEqual({ ...rest, b: shown });
    }
  });
});

test("arrows and copies save nothing of a drag of someone else", async () => {
  await withLines(async (page) => {
    await page.mouse.click(500, 300);
    await drags(page, { b: { x: 0, y: 40 } });
    await page.keyboard.down("ArrowRight");
    expect(await places(page)).toEqual({ ...rest, b: "1 0" });
    await page.keyboard.up("ArrowRight");
    expect(await heard(page)).toEqual([["save", ["b", 1, 0]], ["returned"]]);
    expect(await places(page)).toEqual({ ...rest, b: "1 40" });
    await page.keyboard.press("Control+d");
    expect(await places(page)).toEqual({ ...rest, b: "1 40", copy0: "17 16" });
    expect(await pressed(page)).toEqual(["copy0"]);
  });
});

test("a press beside a peer's drag finds the stroke only where it appears", async () => {
  await withLines(async (page) => {
    await page.addStyleTag({
      content: "[data-mark] path:not([data-ink]) { pointer-events: none }",
    });
    await drags(page, { a: { x: 0, y: 350 } });
    await page.mouse.click(500, 210);
    expect(await pressed(page)).toEqual([]);
    await page.mouse.click(500, 560);
    expect(await pressed(page)).toEqual(["a"]);
    await drags(page, {});
    await page.mouse.click(500, 560);
    expect(await pressed(page)).toEqual([]);
    expect(await heard(page)).toEqual([]);
  });
});

test("a click and a marquee find a mark where someone else has dragged it", async () => {
  await withLines(async (page) => {
    await drags(page, { a: { x: 0, y: 350 } });
    await page.mouse.click(500, 550);
    expect(await pressed(page)).toEqual(["a"]);
    await page.mouse.click(700, 450);
    await page.mouse.move(350, 150);
    await page.mouse.down();
    await page.mouse.move(650, 320);
    await page.mouse.up();
    expect(await pressed(page)).toEqual(["b"]);
    await page.mouse.move(350, 520);
    await page.mouse.down();
    await page.mouse.move(650, 580);
    await page.mouse.up();
    expect(await pressed(page)).toEqual(["a"]);
  });
});

for (const zoom of [0.5, 1, 4]) {
  test(`at zoom ${zoom} a hand that slips in a click moves nothing, and a small slow drag starts without a jump`, async () => {
    await withLines(async (page) => {
      await page.evaluate((by) => window.dragging.drawing.zoom(by), zoom);
      await page.mouse.move(500, 300);
      await page.mouse.down();
      await page.mouse.move(501, 300);
      await page.mouse.move(502, 302);
      await page.mouse.up();
      expect(await heard(page), "no drag and no save").toEqual([]);
      expect(await places(page)).toEqual(rest);
      expect(await pressed(page), "the click selects").toEqual(["b"]);

      const onScreen = async () => {
        const { b } = await places(page);

        return Number(b?.split(" ")[0]) * zoom;
      };

      const steps: Array<number> = [];
      let last = 0;
      await page.mouse.down();

      for (let x = 503; x <= 520; x++) {
        await page.mouse.move(x, 302);
        const now = await onScreen();
        steps.push(now - last);
        last = now;
      }

      expect(Math.max(...steps), "no jump").toBeLessThan(2);
      expect(Math.min(...steps), "never back").toBeGreaterThanOrEqual(0);
      expect(last, "the stroke is under the pointer again").toBeCloseTo(18);
      await page.mouse.up();
      await heard(page);

      await page.mouse.move(520, 302);
      await page.mouse.down();
      await page.mouse.move(525, 302, { steps: 5 });
      await page.mouse.up();
      const ending = await heard(page);
      expect(ending.filter(([kind]) => kind === "save")).toHaveLength(1);
      expect(await onScreen(), "a drag of five pixels counts").toBeGreaterThan(last);
    });
  });
}
