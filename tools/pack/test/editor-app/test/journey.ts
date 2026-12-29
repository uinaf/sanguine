import { encodeServerMessage } from "@sanguine.build/proto/v1";
import type { BrowserContext, Locator, Page, WebSocketRoute } from "playwright";
import { looseObject, number, parse, parseJson, pipe, string, unknown } from "valibot";
import { expect } from "vite-plus/test";

/** At this size one unit of the canvas is one pixel, and its origin is in the middle. */
export const size = { width: 1000, height: 600 };

type At = readonly [number, number];

async function drag(page: Page, [fromX, fromY]: At, [toX, toY]: At): Promise<void> {
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move((fromX + toX) / 2, (fromY + toY) / 2);
  await page.mouse.move(toX, toY);
  await page.mouse.up();
}

const press = (page: Page, name: string): Promise<void> =>
  page.getByRole("button", { name, exact: true }).click();

const boxOf = async (what: Locator) => {
  const { x, y, width, height } = (await what.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

  return [x, y, width, height].map(Math.round);
};

const marksOn = (page: Page): Locator => page.locator("[data-mark]");
const inkOn = (page: Page): Locator => marksOn(page).locator("[data-ink]");
const cardOn = (page: Page): Locator => page.locator(".card");

const statusOn = (page: Page): Locator => page.locator(".sanguine-status");

/** Open for drawing, and everything that this page knows is saved. */
export async function isReady(page: Page): Promise<void> {
  await expect
    .poll(() => page.getByRole("button", { name: "Pen", exact: true }).isEnabled())
    .toBe(true);
  await expect.poll(() => statusOn(page).textContent()).toBe("Saved");
}

const seenBy = (page: Page) => (): Promise<Array<string | null>> =>
  inkOn(page).evaluateAll((all) => all.map((one) => one.getAttribute("d")));

/** Draws, moves, pans, zooms and changes the card, with no server behind the page. */
export async function drawAlone(page: Page, url: string): Promise<void> {
  const problems: Array<string> = [];

  page.on("pageerror", ({ message }) => problems.push(message));
  await page.setViewportSize(size);
  await page.goto(url);

  const card = cardOn(page);
  const ink = inkOn(page);

  await expect.poll(async () => (await boxOf(card)).slice(0, 3)).toEqual([380, 100, 220]);

  await press(page, "Rectangle");
  await drag(page, [650, 350], [750, 420]);
  await expect.poll(() => ink.getAttribute("d")).toBe("M150 50H250V120H150Z");

  await press(page, "Select");
  const notes = page.getByLabel("Notes");

  await notes.fill("A long note\n".repeat(30));
  await notes.evaluate((field) => {
    field.scrollTop = 0;
  });
  await notes.hover();
  await page.mouse.wheel(0, 80);
  await expect
    .poll(() => notes.evaluate((field) => field.scrollTop), { timeout: 3000 })
    .toBeGreaterThan(0);
  expect((await boxOf(card)).slice(0, 3)).toEqual([380, 100, 220]);
  await drag(page, [650, 380], [690, 400]);

  const moved = marksOn(page);

  expect(await moved.getAttribute("transform")).toBe("translate(40 20)");
  await press(page, "Undo");
  expect(await moved.getAttribute("transform")).toBe("translate(0 0)");
  await page.keyboard.press("Control+Shift+z");
  expect(await moved.getAttribute("transform")).toBe("translate(40 20)");

  await press(page, "Hand");
  await drag(page, [300, 500], [350, 530]);
  await expect.poll(async () => (await boxOf(card)).slice(0, 2)).toEqual([430, 130]);

  await press(page, "Zoom in");
  await expect.poll(async () => (await boxOf(card))[2]).toBe(275);

  await press(page, "Select");

  const [gripX = 0, gripY = 0] = await boxOf(page.getByRole("button", { name: "Move card" }));

  await drag(page, [gripX + 20, gripY + 10], [gripX + 70, gripY + 60]);
  await expect.poll(() => card.locator("output").textContent()).toBe("-80, -160");

  await page.getByLabel("Title").fill("Launch");
  await page.getByLabel("Title").press("Control+z");
  expect(await moved.getAttribute("transform")).toBe("translate(40 20)");
  await page.getByLabel("Title").fill("Launch");
  expect(await page.getByLabel("Title").inputValue()).toBe("Launch");

  await press(page, "Paper");

  const editor = page.locator(".sanguine-editor");

  expect(await editor.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(
    "rgb(244, 241, 234)",
  );
  expect(await ink.evaluate((node) => getComputedStyle(node).stroke)).toBe("rgb(38, 34, 26)");

  await page.getByRole("button", { name: /^Fit the drawing/u }).click();
  await press(page, "Eraser");
  await page.mouse.click(690, 400);
  await expect.poll(() => ink.count()).toBe(0);
  await press(page, "Select");
  await card.evaluate((node) => node.setAttribute("contenteditable", "false"));
  await card.locator("output").hover();
  await page.mouse.wheel(0, -80);
  await expect.poll(async () => (await boxOf(card))[2], { timeout: 3000 }).toBeGreaterThan(220);

  const rich = card.locator("output");

  await rich.evaluate((node) => {
    node.setAttribute("contenteditable", "true");
    node.style.cssText = "height: 40px; overflow: auto";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");

    icon.setAttribute("height", "200");
    icon.setAttribute("width", "100%");
    node.replaceChildren(icon);
  });
  await rich.hover();
  await page.mouse.wheel(0, 60);
  await expect
    .poll(() => rich.evaluate((node) => node.scrollTop), { timeout: 3000 })
    .toBeGreaterThan(0);
  expect(problems).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });

  const [, , penWidth = 0, penHeight = 0] = await boxOf(
    page.getByRole("button", { name: "Pen", exact: true }),
  );

  expect(Math.min(penWidth, penHeight)).toBeGreaterThanOrEqual(36);
}

/** Two people in one room. `url` opens it in the page. `later` is a third profile that knows nothing. */
export async function drawTogether(
  { ann, ben, later }: { ann: Page; ben: Page; later: Page },
  url: string,
): Promise<void> {
  for (const page of [ann, ben]) {
    await page.setViewportSize(size);
    await page.goto(url);
    await isReady(page);
  }

  await press(ann, "Rectangle");
  await drag(ann, [650, 350], [750, 420]);

  const drawn = "M150 50H250V120H150Z";

  await expect.poll(seenBy(ben)).toEqual([drawn]);
  await press(ben, "Select");
  await drag(ben, [650, 380], [690, 400]);
  await expect.poll(() => marksOn(ann).getAttribute("transform")).toBe("translate(40 20)");

  await ann.reload();
  await isReady(ann);
  await expect.poll(seenBy(ann)).toEqual([drawn]);

  await later.goto(url);
  await isReady(later);
  await expect.poll(seenBy(later)).toEqual([drawn]);
  expect(await marksOn(later).getAttribute("transform")).toBe("translate(40 20)");
}

const Packet = pipe(string(), parseJson(), looseObject({ elapsed: number(), sample: unknown() }));

async function relay(pages: ReadonlyArray<Page>, path: string): Promise<void> {
  const open = new Map<WebSocketRoute, { readonly connection: string; readonly at: number }>();

  for (const page of pages) {
    const tab = crypto.randomUUID();
    let sequence = 0;

    await page.routeWebSocket(new RegExp(`${path}$`, "u"), (socket) => {
      const connection = crypto.randomUUID();

      open.set(socket, { connection, at: performance.now() });
      socket.onClose(() => {
        open.delete(socket);
      });
      socket.onMessage((message) => {
        const { sample } = parse(Packet, message);

        sequence += 1;

        for (const [other, { connection: theirs, at }] of open) {
          if (other !== socket) {
            const elapsed = performance.now() - at;

            other.send(
              JSON.stringify({
                ...{ connection: theirs, elapsed, sample },
                ...{ tab, writer: "somebody", sequence },
              }),
            );
          }
        }
      });
      socket.send(JSON.stringify({ joined: connection }));
    });
  }
}

/** One person sees the cursor and the unfinished stroke of the other, and then one saved mark. */
export async function watchDrawing(
  { ann, ben }: { ann: Page; ben: Page },
  url: string,
): Promise<void> {
  await relay([ann, ben], "/cursors");

  for (const page of [ann, ben]) {
    await page.setViewportSize(size);
    await page.goto(`${url}&presence=/cursors`);
    await isReady(page);
  }

  const before = await inkOn(ben).count();
  const trail = ben.locator(".sanguine-trail path");

  await press(ann, "Pen");
  await press(ann, "Ink: red");
  await ann.mouse.move(200, 400);
  await ann.mouse.down();
  await ann.mouse.move(240, 440);

  await expect.poll(() => trail.getAttribute("d")).toBe("M-300 100L-260 140");
  await expect
    .poll(() => boxOf(ben.locator(".sanguine-cursor[data-color='red']")))
    .toEqual([234, 434, 12, 12]);
  expect(await inkOn(ben).count()).toBe(before);

  await ann.mouse.up();
  await expect.poll(() => inkOn(ben).count()).toBe(before + 1);
  await expect.poll(() => trail.count()).toBe(0);

  await ben.setViewportSize({ width: 390, height: 844 });
  await ann.mouse.move(500, 300);
  const cursor = ben.locator(".sanguine-cursor");
  await expect.poll(() => boxOf(cursor)).toEqual([189, 416, 12, 12]);
  await press(ben, "Zoom in");
  await expect.poll(() => boxOf(cursor)).toEqual([189, 416, 12, 12]);
  await press(ben, "Paper");
  await expect
    .poll(() =>
      inkOn(ben).evaluateAll((paths) => paths.map((path) => getComputedStyle(path).stroke)),
    )
    .toContain("rgb(38, 34, 26)");
  await ben.setViewportSize(size);
}

/** Keep a drawing tool active while a new connection waits for its welcome. */
export async function checkClosedPaper(page: Page, url: string): Promise<void> {
  const joined = Promise.withResolvers<WebSocketRoute>();
  const welcome = Promise.withResolvers<void>();
  const preview = page.locator(".sanguine-paper path[pointer-events=none]");

  await page.setViewportSize(size);
  await page.goto(`${url}&other=second`);
  await isReady(page);
  await press(page, "Rectangle");
  await page.routeWebSocket(/\/sanguine\/canvas\//u, (socket) => {
    const server = socket.connectToServer();
    server.onMessage(async (message) => {
      joined.resolve(socket);
      await welcome.promise;
      socket.send(message);
    });
  });
  await press(page, "Sign in");
  const socket = await joined.promise;

  const rights = (canEdit: boolean) => {
    const message = encodeServerMessage({
      kind: {
        case: "rights",
        value: {
          ...{ canView: true, canComment: false, canSuggest: false, canEdit },
          ...{ canApprove: false, canExport: false, canAdmin: false },
        },
      },
    });

    socket.send(message.ok ? Buffer.from(message.bytes) : expect.fail("invalid rights"));
  };

  const begin = async () => {
    await page.mouse.move(200, 300);
    await page.mouse.down();
    await page.mouse.move(240, 340);
  };

  const paperReceivesInput = () =>
    page.evaluate(() => Boolean(document.elementFromPoint(200, 300)?.closest(".sanguine-paper")));

  try {
    expect.soft(await paperReceivesInput(), "opening").toBe(false);
    await begin();
    expect.soft(await preview.count(), "opening").toBe(0);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  } finally {
    welcome.resolve();
  }

  await isReady(page);
  const before = await inkOn(page).count();

  expect(await paperReceivesInput()).toBe(true);
  await begin();
  expect(await preview.count()).toBe(1);
  rights(false);
  await expect.poll(() => statusOn(page).textContent()).toBe("You can only look at this drawing.");
  expect.soft(await preview.count(), "editing ended").toBe(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect.soft(await paperReceivesInput(), "view only").toBe(false);
  await begin();
  expect.soft(await preview.count(), "view only").toBe(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.getByLabel("Notes").click({ timeout: 3000 });
  await page.keyboard.type("local");
  expect(await page.getByLabel("Notes").inputValue()).toContain("local");
  rights(true);
  await isReady(page);
  expect(await inkOn(page).count()).toBe(before);
}

/** A stroke that began in one room, or with one pass, never ends in the next. */
export async function switchWhileDrawing(page: Page, url: string): Promise<void> {
  await page.setViewportSize(size);
  await page.goto(`${url}&other=second`);
  await isReady(page);

  const before = await inkOn(page).count();

  const change = (name: string) =>
    page.getByRole("button", { name, exact: true }).evaluate((node: HTMLElement) => {
      node.click();
    });

  const drawOver = async (name: string) => {
    await page.mouse.move(200, 300);
    await page.mouse.down();
    await page.mouse.move(240, 340);
    await expect
      .poll(() => page.locator(".sanguine-paper path[pointer-events=none]").count())
      .toBe(1);
    await change(name);
    await isReady(page);
    await page.mouse.move(300, 400);
    await page.mouse.up();
    await page.waitForTimeout(500);
    await isReady(page);
  };

  await press(page, "Rectangle");
  await drawOver("Sign in");
  expect(await inkOn(page).count()).toBe(before);

  await drawOver("Other room");
  expect(await inkOn(page).count()).toBe(0);

  await drag(page, [600, 400], [660, 460]);
  await expect.poll(() => inkOn(page).count()).toBe(1);
  await isReady(page);
  await change("Other room");
  await expect.poll(() => inkOn(page).count()).toBe(before);
}

async function cutter(context: BrowserContext) {
  const open = new Set<WebSocketRoute>();
  let isCut = false;

  await context.routeWebSocket(/\/sanguine\/canvas\//u, async (socket) => {
    if (isCut) {
      await socket.close();

      return;
    }

    const server = socket.connectToServer();

    open.add(socket);
    socket.onClose(async (code, reason) => {
      open.delete(socket);
      await server.close({ ...(code === undefined ? null : { code }), reason: reason ?? "" });
    });
  });

  return {
    cut: async () => {
      isCut = true;

      for (const socket of open) {
        await socket.close();
      }

      open.clear();
    },
    join: () => {
      isCut = false;
    },
  };
}

const keptOn = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const opening = indexedDB.open("sanguine drawing");

        opening.addEventListener("error", () => reject(new Error("there is no store")));
        opening.addEventListener("success", () => {
          const store = opening.result;
          const reading = store.transaction("tabs").objectStore("tabs").getAll();

          reading.addEventListener("success", () => {
            const tabs: Array<unknown> = reading.result;

            store.close();
            resolve(tabs.filter((tab) => JSON.stringify(tab).includes('"state":"open"')).length);
          });
        });
      }),
  );

/** Draws without a connection, loads the page again, and decides about each stroke that never went out. */
export async function recover(context: BrowserContext, ben: Page, url: string): Promise<void> {
  const line = await cutter(context);
  let ann = await context.newPage();

  for (const page of [ann, ben]) {
    await page.setViewportSize(size);
    await page.goto(url);
    await isReady(page);
  }

  const before = await inkOn(ben).count();
  const items = () => ann.getByRole("group", { name: "Unsaved" }).getByRole("alert");

  const drawOffline = async (from: At, to: At) => {
    await line.cut();
    await expect.poll(() => statusOn(ann).textContent()).toBe("No connection.");
    await press(ann, "Rectangle");
    await drag(ann, from, to);
    await expect
      .poll(() => statusOn(ann).textContent())
      .toBe("No connection. 1 change is not saved yet. Kept on this device.");
    expect(await inkOn(ann).count()).toBe((await inkOn(ben).count()) + 1);
    expect(await keptOn(ann)).toBe(1);
  };

  await drawOffline([200, 450], [260, 500]);
  await ann.reload();
  await expect.poll(() => statusOn(ann).textContent()).toContain("No connection.");
  expect(await statusOn(ann).textContent()).not.toContain("Saved");
  await ann.close();

  line.join();
  ann = await context.newPage();
  await ann.setViewportSize(size);
  await ann.goto(url);
  await expect.poll(() => items().count()).toBe(1);
  await expect.poll(() => statusOn(ann).textContent()).toBe("1 change needs your decision.");
  expect(await items().textContent()).toContain("a new white stroke");
  await ann.waitForTimeout(1500);
  expect([await inkOn(ann).count(), await inkOn(ben).count()]).toEqual([before, before]);

  await ann.getByRole("button", { name: "Send again: a new white stroke" }).click();
  await isReady(ann);
  expect(await items().count()).toBe(0);
  await expect.poll(() => inkOn(ben).count()).toBe(before + 1);

  await ann.reload();
  await isReady(ann);
  expect([await items().count(), await inkOn(ann).count()]).toEqual([0, before + 1]);

  await drawOffline([300, 450], [360, 500]);
  await ann.close();
  line.join();
  ann = await context.newPage();
  await ann.goto(url);
  await ann.getByRole("button", { name: "Drop it: a new white stroke" }).click();
  await isReady(ann);
  await ann.reload();
  await isReady(ann);
  expect([await items().count(), await inkOn(ann).count(), await inkOn(ben).count()]).toEqual([
    0,
    before + 1,
    before + 1,
  ]);
}
