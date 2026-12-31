import { setTimeout as wait } from "node:timers/promises";
import type { CDPSession, Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { openHome } from "../../apps/www/test/home-host.ts";
import { openEditor } from "../../packages/react/test/open-editor.ts";
import { browserName } from "../../tools/browser.ts";
import { CouldNotRun } from "../../tools/exit.ts";

type Heard = { type: string; on: string; at: number; x: number; y: number };

type Point = { x: number; y: number };

declare global {
  interface Window {
    heard: Array<Heard>;
  }
}

const onChromium = test.runIf(browserName() === "chromium");
const soon = { timeout: 5000 };

const saved = (page: Page) =>
  expect.poll(() => page.locator("#save").innerText(), { timeout: 20_000 }).toBe("Saved");

async function ready(page: Page) {
  await page.locator("#controls:not([inert])").waitFor({ state: "attached" });

  if (new URL(page.url()).pathname === "/") {
    await saved(page);
  }

  await listen(page);
}

async function listen(page: Page) {
  await page.evaluate(() => {
    window.heard = [];

    for (const type of ["pointerdown", "pointermove", "pointerup", "click"] as const) {
      window.addEventListener(
        type,
        (event) => {
          const { timeStamp, clientX, clientY } = event;
          const path = event.composedPath();
          const nodes = document.querySelectorAll<HTMLElement>("#paper, .sanguine-paper, button");
          const node = Array.from(nodes).find((each) => path.includes(each));
          const isDrawing = node?.matches(".sanguine-paper");
          const on = isDrawing ? "paper" : node?.id || node?.dataset["tool"] || node?.ariaLabel;

          window.heard.push({ type, on: on ?? "", at: timeStamp, x: clientX, y: clientY });
        },
        { capture: true, passive: true },
      );
    }
  });
}

async function openPhone() {
  const { visit } = await openHome();
  const page = await visit("ann@example.org", 390);
  await ready(page);

  return { page, session: await page.context().newCDPSession(page) };
}

const clicks = (page: Page) =>
  page.evaluate(() =>
    window.heard.filter(({ type, on }) => type === "click" && on !== "paper").map(({ on }) => on),
  );

const popovers = (page: Page) =>
  page.evaluate(() => Array.from(document.querySelectorAll(":popover-open"), ({ id }) => id));

const marks = (page: Page) => page.locator("[data-mark]").count();

async function middle(page: Page, selector: string): Promise<Point> {
  const box = (await page.locator(selector).boundingBox()) ?? expect.fail(`no ${selector}`);

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const touch = (
  session: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  ...fingers: ReadonlyArray<Point>
) =>
  session.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: fingers.map(({ x, y }, id) => ({ x, y, id })),
  });

async function press(session: CDPSession, at: Point) {
  await touch(session, "touchStart", at);
  await wait(60);
  await touch(session, "touchEnd");
}

async function quickStroke(session: CDPSession, steps = 7) {
  const sent: Array<Promise<unknown>> = [];
  const began = performance.now();

  const send = (type: "touchStart" | "touchMove" | "touchEnd", ...fingers: Array<Point>) => {
    const answer = touch(session, type, ...fingers);
    answer.catch(() => {});
    sent.push(answer);
  };

  send("touchStart", { x: 110, y: 280 });

  for (let step = 1; step <= steps; step++) {
    await wait(Math.max(0, began + step * 20 - performance.now()));
    const px = 1.5 * (performance.now() - began);
    send("touchMove", { x: 110 + px * 0.8, y: 280 + px * 0.6 });
  }

  await wait(10);
  send("touchEnd");
  const lifted = performance.now();
  await Promise.all(sent);

  return lifted;
}

function wasQuick(heard: ReadonlyArray<Heard>, control: string) {
  const end = heard.findLastIndex(({ type, on }) => type === "pointerup" && on === "paper");
  const up = heard[end];
  const before = heard.slice(0, end);
  const moves = before.filter(({ type, on }) => type === "pointermove" && on === "paper");
  const last = moves.at(-1);
  const early = last && moves.findLast(({ at }) => last.at - at >= 30);
  const next = heard.slice(end).find(({ type, on }) => type === "pointerdown" && on === control);

  if (!up || !last || !early || !next) {
    return false;
  }

  const speed = Math.hypot(last.x - early.x, last.y - early.y) / (last.at - early.at);

  return speed >= 1 && up.at - last.at <= 30 && next.at - up.at <= 200;
}

async function reopen(page: Page) {
  if (new URL(page.url()).pathname === "/") {
    await saved(page);
  }

  await page.reload();
  await ready(page);
}

async function strokeThenTap(
  page: Page,
  session: CDPSession,
  selector: string,
  control: string,
  again = reopen,
) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await again(page);
    const before = await marks(page);
    const at = await middle(page, selector);
    const lifted = await quickStroke(session);
    await wait(Math.max(0, lifted + 80 - performance.now()));
    await press(session, at);

    if (wasQuick(await page.evaluate(() => window.heard), control)) {
      return before;
    }
  }

  throw new CouldNotRun("no quick stroke with a quick tap reached the page in three attempts");
}

const onDrawing = { x: 60, y: 450 };

async function taps(page: Page, session: CDPSession) {
  const first = await strokeThenTap(page, session, "#swatch", "swatch");
  await expect.poll(() => clicks(page), soon).toEqual(["swatch"]);
  expect(await popovers(page)).toEqual(["colors"]);
  expect(await marks(page), "the stroke stays").toBe(first + 1);

  const second = await strokeThenTap(page, session, '[data-tool="box"]', "box");
  await expect.poll(() => clicks(page), soon).toEqual(["box"]);
  expect(await page.locator('[data-tool="box"]').getAttribute("aria-pressed")).toBe("true");
  expect(await marks(page), "the stroke stays").toBe(second + 1);
}

onChromium("a tap on a control right after a quick stroke counts once", async () => {
  const { page, session } = await openPhone();
  await taps(page, session);
});

onChromium("in the example a tap on a control after a quick stroke counts once", async () => {
  const { page, session } = await openPhone();
  expect((await page.goto(new URL("/example/", page.url()).href))?.status()).toBe(200);
  await ready(page);
  await taps(page, session);
});

onChromium("in the React editor a tap on a control after a quick stroke counts once", async () => {
  await using cleanup = new AsyncDisposableStack();
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
  const { page } = await openEditor(cleanup, "/", phone);
  const session = await page.context().newCDPSession(page);
  const box = page.getByRole("button", { name: "Rectangle", exact: true });

  const before = await strokeThenTap(
    page,
    session,
    "[aria-label=Rectangle]",
    "Rectangle",
    async () => {
      await page.reload();
      await page.getByRole("button", { name: "Pen", exact: true }).click();
      await listen(page);
    },
  );

  await expect.poll(() => clicks(page), soon).toEqual(["Rectangle"]);
  expect(await box.getAttribute("aria-pressed")).toBe("true");
  expect(await marks(page), "the stroke stays").toBe(before + 1);
});

onChromium("a tap on the drawing closes an open popover", async () => {
  const { page, session } = await openPhone();

  for (const [selector, popover] of [
    ["#swatch", "colors"],
    ["#menu", "options"],
  ] as const) {
    await press(session, await middle(page, selector));
    await expect.poll(() => popovers(page), soon).toEqual([popover]);
    await press(session, onDrawing);
    await expect.poll(() => popovers(page), soon).toEqual([]);
  }
});

onChromium("taps, a key, the mouse, a pinch and short strokes work as usual", async () => {
  const { page, session } = await openPhone();
  const swatch = await middle(page, "#swatch");

  await press(session, swatch);
  await expect.poll(() => popovers(page), soon).toEqual(["colors"]);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("swatch");
  await press(session, swatch);
  await expect.poll(() => popovers(page), soon).toEqual([]);
  expect(await clicks(page)).toEqual(["swatch", "swatch"]);

  await page.locator("#swatch").press("Enter");
  await expect.poll(() => popovers(page), soon).toEqual(["colors"]);
  await page.mouse.click(onDrawing.x, onDrawing.y);
  await expect.poll(() => popovers(page), soon).toEqual([]);

  const zoom = () => page.locator("#fit").textContent();
  const before = { zoom: await zoom(), marks: await marks(page) };
  await touch(session, "touchStart", { x: 160, y: 350 });
  await touch(session, "touchStart", { x: 160, y: 350 }, { x: 200, y: 350 });
  await touch(session, "touchMove", { x: 130, y: 350 }, { x: 230, y: 350 });
  await touch(session, "touchMove", { x: 100, y: 350 }, { x: 260, y: 350 });
  await touch(session, "touchEnd");
  await expect.poll(zoom, soon).not.toBe(before.zoom);
  expect(await marks(page), "a pinch leaves no ink").toBe(before.marks);

  await quickStroke(session, 2);
  await quickStroke(session, 2);
  await expect.poll(() => marks(page), soon).toBe(before.marks + 2);
});
