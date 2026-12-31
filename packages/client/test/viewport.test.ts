import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";
import { launchBrowser } from "../../../tools/launch.ts";
import type { Presence, surface } from "@sanguine.build/client/editor";

const entry = import.meta.resolve("@sanguine.build/client/editor");

type View = { box: Array<number>; percent: number };

type Place = { x: number; y: number };

declare global {
  interface Window {
    view: {
      drawing: ReturnType<typeof surface>;
      heard: Array<View>;
      told: Array<Presence | null>;
      whenZoomed: (() => void) | undefined;
      /** The view and how often it was written since the last call. */
      read: () => { box: Array<number>; writes: number };
      wheel: (at: Place, factor: number) => void;
      /** What the browser itself paints at a place on the screen. */
      under: (at: Place) => Place;
    };
  }
}

async function withDrawing(
  run: (page: Page, browser: string) => Promise<void>,
  reference = "",
): Promise<void> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 }, hasTouch: true });
    await page.route("https://sanguine.build/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<style>body{margin:0}svg{position:absolute;top:0;left:0;width:1000px;height:600px}</style>
            ${reference}<svg id="drawing"></svg>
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
    await page.evaluate(async () => {
      const svg = document.querySelector<SVGSVGElement>("#drawing")!;
      const box = () => (svg.getAttribute("viewBox") ?? "").split(" ").map(Number);
      const heard: Array<View> = [];
      const told: Array<Presence | null> = [];

      const drawing = window.surface(
        svg,
        {
          save() {},
          select() {},
          zoom(percent) {
            heard.push({ box: box(), percent });
            window.view?.whenZoomed?.();
          },
          presence: (presence) => told.push(presence),
        },
        document.querySelector<SVGSVGElement>("#reference"),
      );

      let writes = 0;

      const watcher = new MutationObserver((changes) => {
        writes += changes.length;
      });

      watcher.observe(svg, { attributeFilter: ["viewBox"] });

      window.view = {
        drawing,
        heard,
        told,
        whenZoomed: undefined,
        read() {
          const seen = { box: box(), writes: writes + watcher.takeRecords().length };
          writes = 0;

          return seen;
        },
        wheel: ({ x, y }, factor) =>
          svg.dispatchEvent(
            new WheelEvent("wheel", {
              clientX: x,
              clientY: y,
              deltaY: -500 * Math.log(factor),
              cancelable: true,
            }),
          ),
        under({ x, y }) {
          const place = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!.inverse());

          return { x: place.x, y: place.y };
        },
      };

      const drawingIsMeasured = new Promise<void>((done) => {
        const later = new ResizeObserver(() => {
          later.disconnect();
          done();
        });

        later.observe(svg);
      });

      await drawingIsMeasured;
    });
    await run(page, browser.browserType().name());
  } finally {
    await browser.close();
  }
}

function expectNear(actual: ReadonlyArray<number>, expected: ReadonlyArray<number>) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => expect.soft(actual[i]).toBeCloseTo(value, 3));
}

test("a zoom away from the middle writes the view once, and keeps the place under the pointer", async () => {
  await withDrawing(async (page) => {
    const steps = [
      { at: { x: 250, y: 150 }, factor: 2, box: [-375, -225, 500, 300], under: [-250, -150] },
      { at: { x: 1000, y: 0 }, factor: 2, box: [-125, -225, 250, 150], under: [125, -225] },
      { at: { x: 0, y: 600 }, factor: 1 / 8, box: [-125, -1275, 2000, 1200], under: [-125, -75] },
    ];

    for (const { at, factor, box, under } of steps) {
      const seen = await page.evaluate(
        ([place, by]) => {
          window.view.read();
          window.view.wheel(place, by);

          return { ...window.view.read(), under: window.view.under(place) };
        },
        [at, factor] as const,
      );

      expect.soft(seen.writes).toBe(1);
      expectNear(seen.box, box);
      expectNear([seen.under.x, seen.under.y], under);
    }
  });
});

test("the limits of the zoom hold away from the middle, and a zoom beyond them writes nothing", async () => {
  await withDrawing(async (page) => {
    for (const { factor, percent, box } of [
      { factor: 100, percent: 800, box: [-281.25, -168.75, 125, 75] },
      { factor: 1 / 1000, percent: 20, box: [-1500, -900, 5000, 3000] },
    ]) {
      const [reached, beyond] = await page.evaluate((by) => {
        const at = { x: 250, y: 150 };
        window.view.read();
        window.view.wheel(at, by);
        const first = window.view.read();
        window.view.wheel(at, by);

        return [first, window.view.read()] as const;
      }, factor);

      expect.soft(reached.writes).toBe(1);
      expectNear(reached.box, box);
      expect.soft(beyond).toEqual({ box: reached.box, writes: 0 });
      expect.soft(await page.evaluate(() => window.view.heard.at(-1)?.percent)).toBe(percent);
    }
  });
});

test("each finger that moves in a pinch writes the view once", async ({ skip }) => {
  await withDrawing(async (page, browser) => {
    skip(browser !== "chromium", "Only Chromium can send two fingers");
    const session = await page.context().newCDPSession(page);

    const touch = (type: "touchStart" | "touchMove" | "touchEnd", xs: Array<number>) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: xs.map((x, id) => ({ x, y: 150, id })),
      });

    await touch("touchStart", [200, 300]);
    await page.evaluate(() => {
      window.view.read();
      let moves = 0;
      document.querySelector("#drawing")!.addEventListener("pointermove", () => {
        document.body.dataset["moves"] = String(++moves);
      });
    });
    await touch("touchMove", [150, 350]);
    const { box, writes } = await page.evaluate(() => window.view.read());
    expect(await page.locator("body").getAttribute("data-moves")).toBe("2");
    expect.soft(writes).toBe(2);
    expectNear(box, [-375, -225, 500, 300]);
    await touch("touchEnd", []);
  });
});

test("zooming in and back at one place returns to the drawing of the page", async () => {
  await withDrawing(async (page) => {
    const matrix = (id: string) =>
      page.locator(id).evaluate((node: SVGSVGElement) => {
        const { a, d, e, f } = node.getScreenCTM()!;

        return [a, d, e, f];
      });

    const drawn = await matrix("#reference");
    expectNear(drawn, [0.8, 0.8, 420, 260]);
    expectNear(await matrix("#drawing"), drawn);

    for (const { factor, moved } of [
      { factor: 1.7, moved: true },
      { factor: 1 / 1.7, moved: false },
    ]) {
      const seen = await page.evaluate((by) => {
        window.view.read();
        window.view.wheel({ x: 130, y: 90 }, by);

        return { writes: window.view.read().writes, moved: window.view.drawing.moved() };
      }, factor);

      expect.soft(seen).toEqual({ writes: 1, moved });
    }

    expectNear(await matrix("#drawing"), drawn);
  }, `<svg id="reference" viewBox="-525 -325 1250 750"></svg>`);
});

test("an app that resizes the drawing while it hears of a zoom keeps the place under the pointer", async () => {
  await withDrawing(async (page) => {
    const at = { x: 250, y: 150 };

    const seen = await page.evaluate((place) => {
      const svg = document.querySelector<SVGSVGElement>("#drawing")!;
      window.view.whenZoomed = () => {
        svg.style.left = "40px";
        svg.style.width = "1100px";
      };

      window.view.read();
      window.view.wheel(place, 2);

      return {
        ...window.view.read(),
        heard: window.view.heard,
        under: window.view.under(place),
      };
    }, at);

    expect(seen.heard).toHaveLength(1);
    expect(seen.heard[0]?.percent).toBe(200);
    expectNear(seen.heard[0]!.box, [-375, -225, 500, 300]);
    expect.soft(seen.writes).toBe(2);
    expectNear(seen.box, [-355, -225, 550, 300]);
    expectNear([seen.under.x, seen.under.y], [-250, -150]);

    await page.evaluate(
      () =>
        new Promise((done) => {
          requestAnimationFrame(() => requestAnimationFrame(done));
        }),
    );
    expectNear(await page.evaluate(() => window.view.read().box), [-355, -225, 550, 300]);
  });
});

for (const { name, style, box } of [
  { name: "lower", style: "height:480px", box: [-406.25, -243.75, 625, 300] },
  {
    name: "smaller around the same middle",
    style: "left:100px;top:60px;width:800px;height:480px",
    box: [-343.75, -206.25, 500, 300],
  },
]) {
  test(`an app that makes the drawing ${name} while it hears of a zoom keeps the place under the pointer`, async () => {
    await withDrawing(async (page) => {
      const seen = await page.evaluate((next) => {
        const place = { x: 250, y: 150 };
        window.view.whenZoomed = () => {
          document.querySelector("#drawing")!.setAttribute("style", next);
        };

        window.view.read();
        window.view.wheel(place, 2);

        return { ...window.view.read(), under: window.view.under(place) };
      }, style);

      expect.soft(seen.writes).toBe(2);
      expectNear(seen.box, box);
      expectNear([seen.under.x, seen.under.y], [-250, -150]);
    });
  });
}

test("a phone zooms with the drawing of the page, also when the app makes both smaller", async () => {
  await withDrawing(
    async (page) => {
      const zoom = (factor: number) =>
        page.evaluate((by) => {
          const place = { x: 100, y: 200 };
          window.view.read();
          window.view.wheel(place, by);

          return {
            ...window.view.read(),
            moved: window.view.drawing.moved(),
            under: window.view.under(place),
          };
        }, factor);

      const near = await zoom(2);
      expect.soft(near).toMatchObject({ writes: 1, moved: true });
      expectNear(near.box, [-319.7436, -551.2821, 430, 771.7949]);
      const back = await zoom(1 / 2);
      expect.soft(back).toMatchObject({ writes: 1, moved: false });
      expectNear(back.box, [-430, -771.7949, 860, 1543.5897]);

      await page.evaluate(() => {
        window.view.whenZoomed = () => document.body.classList.add("smaller");
      });
      const smaller = await zoom(2);
      expect.soft(smaller).toMatchObject({ writes: 2, moved: true });
      expectNear(smaller.box, [-316.9872, -569.6581, 430, 836.1111]);
      expectNear([smaller.under.x, smaller.under.y], [-209.4872, -330.7692]);
    },
    `<style>body svg{width:390px;height:700px}.smaller svg{left:10px;width:360px}</style>
      <svg id="reference" viewBox="-430 -350 860 700"></svg>`,
  );
});

for (const { name, reference, at, style, under, box } of [
  {
    name: "a phone with the drawing of the page",
    reference: `<style>body svg{width:390px;height:700px}</style>
      <svg id="reference" viewBox="-430 -350 860 700"></svg>`,
    at: { x: 100, y: 200 },
    style: "left:10px;width:360px",
    under: [-215, -358.3333],
    box: [-322.5, -597.2222, 430, 836.1111],
  },
  {
    name: "a wide page",
    reference: "",
    at: { x: 250, y: 150 },
    style: "width:800px;height:480px",
    under: [-187.5, -112.5],
    box: [-343.75, -206.25, 500, 300],
  },
]) {
  test(`on ${name}, a pointer right after a resize finds the place that is painted under it`, async () => {
    await withDrawing(async (page) => {
      const seen = await page.evaluate(
        ({ place, next }) => {
          const svg = document.querySelector<SVGSVGElement>("#drawing")!;

          for (const drawing of document.querySelectorAll("svg")) {
            drawing.setAttribute("style", next);
          }

          const painted = window.view.under(place);
          window.view.told.length = 0;
          svg.dispatchEvent(
            new PointerEvent("pointermove", {
              clientX: place.x,
              clientY: place.y,
              isPrimary: true,
            }),
          );
          const told = window.view.told[0]?.at;
          window.view.wheel(place, 2);

          return { painted, told, box: window.view.read().box, under: window.view.under(place) };
        },
        { place: at, next: style },
      );

      expectNear([seen.painted.x, seen.painted.y], under);
      expectNear([seen.told!.x, seen.told!.y], under);
      expectNear(seen.box, box);
      expectNear([seen.under.x, seen.under.y], under);
    }, reference);
  });
}

test("a press after the drawing gets narrower picks only the stroke under the new view", async () => {
  await withDrawing(async (page) => {
    const seen = await page.evaluate(() => {
      const svg = document.querySelector<SVGSVGElement>("#drawing")!;
      const ink = JSON.stringify({ d: "M0 -60L0 60", x: 400, y: 0, color: "white", width: 4 });
      window.view.drawing.render([{ id: "line", writer: "You", ink }]);
      svg.setPointerCapture = () => {};

      function press(x: number) {
        svg.style.width = "1200px";
        window.view.drawing.fit();
        svg.style.width = "1000px";
        const target = document.elementFromPoint(x, 300)!;
        const options = { clientX: x, clientY: 300, bubbles: true, pointerId: 1, isPrimary: true };
        target.dispatchEvent(new PointerEvent("pointerdown", options));
        svg.dispatchEvent(new PointerEvent("pointerup", options));

        return document.querySelector("[aria-pressed=true]")?.getAttribute("data-mark") ?? null;
      }

      return [press(900), press(833)];
    });

    expect(seen).toEqual(["line", null]);
  });
});

test("the first pointer follows a second resize inside the app's zoom callback", async () => {
  await withDrawing(
    async (page) => {
      const seen = await page.evaluate(() => {
        const place = { x: 100, y: 200 };
        const drawings = document.querySelectorAll("svg");

        const resize = (style: string) => {
          for (const svg of drawings) {
            svg.setAttribute("style", style);
          }
        };

        window.view.whenZoomed = () => resize("left:60px;width:300px;height:700px");
        resize("left:10px;width:360px;height:700px");
        window.view.told.length = 0;
        document.querySelector("#drawing")!.dispatchEvent(
          new PointerEvent("pointermove", {
            clientX: place.x,
            clientY: place.y,
            isPrimary: true,
          }),
        );

        return { told: window.view.told[0]?.at, under: window.view.under(place) };
      });

      expectNear([seen.under.x, seen.under.y], [-315.3333, -430]);
      expectNear([seen.told!.x, seen.told!.y], [seen.under.x, seen.under.y]);
    },
    `<style>body svg{width:390px;height:700px}</style>
      <svg id="reference" viewBox="-430 -350 860 700"></svg>`,
  );
});

test("a zoom around the middle of a moved view writes once, and tells where the pointer rests", async () => {
  await withDrawing(async (page) => {
    await page.evaluate(() => window.view.wheel({ x: 0, y: 0 }, 2));
    await page.mouse.move(700, 400);

    const seen = await page.evaluate(() => {
      window.view.read();
      window.view.told.length = 0;
      window.view.drawing.zoom(2);

      return { ...window.view.read(), told: window.view.told };
    });

    expect.soft(seen.writes).toBe(1);
    expectNear(seen.box, [-375, -225, 250, 150]);
    expect(seen.told).toHaveLength(1);
    expectNear([seen.told[0]!.at.x, seen.told[0]!.at.y], [-200, -125]);
  });
});
