import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { pausedMs } from "../src/drawing/limits.ts";
import { assertionFor, limitedKey, openRestricted } from "./restricted-host.ts";
import { openSharedPage } from "./shared-page.ts";
import { draw, marks, openHome, ready } from "./home-host.ts";

const byAgent = (page: Page) =>
  page
    .locator("#paper [data-mark]")
    .evaluateAll(
      (all) =>
        all.filter((mark) => !mark.getAttribute("data-writer")?.startsWith("Visitor")).length,
    );

test("an agent draws beside two people, line by line, and one click takes back all of it", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const ben = await visit("ben@example.org", 1280);

  await Promise.all([ann, ben].map(ready));
  await ann.getByRole("button", { name: "Add agent" }).click();

  const cursor = ben.locator("#peers [data-peer] text").filter({ hasText: / · agent$/u });

  await cursor.first().waitFor();
  await ben.locator("#peers polyline:not([points=''])").first().waitFor({ state: "attached" });
  await expect.poll(() => byAgent(ben)).toBeGreaterThan(0);

  await draw(ben, 480);
  await ready(ben);
  await expect.poll(() => byAgent(ann), { timeout: 20_000 }).toBeGreaterThan(8);

  await ann.reload();
  await ready(ann);
  await ann.locator("#drawers").click();
  await ann.getByRole("button", { name: /^Undo everything/u }).click();
  await expect.poll(() => byAgent(ben)).toBe(0);
  await cursor.first().waitFor({ state: "detached" });
  await ann.reload();
  await ready(ann);

  for (const page of [ann, ben]) {
    expect(await marks(page).count(), "only the stroke of Ben").toBe(1);
  }
}, 90_000);

test("four agents draw at once, a fifth hears why not, and Stop keeps what is drawn", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const add = ann.getByRole("button", { name: "Add agent" });
  const rows = ann.locator("#agents [data-agent]");

  await ready(ann);

  for (let agent = 0; agent < 4; agent += 1) {
    await add.click();
  }

  await expect.poll(() => rows.count()).toBe(4);

  const names = await rows.locator("span").allTextContents();

  expect(new Set(names).size).toBe(4);
  await add.click();
  await expect
    .poll(() => ann.locator("#agent-problem").textContent())
    .toContain("Four agents are drawing");
  await expect.poll(() => byAgent(ann), { timeout: 20_000 }).toBeGreaterThan(4);

  await ann.locator("#drawers").click();

  const stops = ann.getByRole("button", { name: /^Stop/u });

  while ((await stops.count()) > 0) {
    await stops.first().click();
    await stops
      .first()
      .waitFor({ state: "hidden", timeout: 5000 })
      .catch(() => {});
  }

  await expect.poll(() => ann.locator("#peers [data-peer]").count()).toBe(0);

  const kept = await byAgent(ann);

  expect(kept).toBeGreaterThan(4);
  await ann.reload();
  await ready(ann);
  expect(await byAgent(ann)).toBe(kept);
}, 90_000);

test("only a tester with a profile adds agents, and hears it when the model does not answer", async () => {
  const host = await openRestricted();
  const signed = assertionFor("ann@example.org");
  const visit = await host.ask("/", { signed });
  const cookie = String(visit.headers["set-cookie"]).split(";")[0] ?? "";
  const body = JSON.stringify({ x: 0, y: 0, width: 800, height: 600 });

  const add = (asked: Partial<Parameters<typeof host.ask>[1]> = {}) =>
    host.ask("/agents/add", {
      ...{ method: "POST", signed, cookie, body, headers: { Origin: host.origin } },
      ...asked,
    });

  const status = async (asked?: Parameters<typeof add>[0]) => (await add(asked)).status;

  expect(await status({ headers: { Origin: "https://example.com" } })).toBe(403);
  expect(await status({ cookie: "" })).toBe(403);
  expect(await status({ body: '{"x":0}' })).toBe(400);
  expect(await add(), "nobody is on the page").toMatchObject({
    status: 200,
    text: expect.stringMatching(
      /^place .+\nname [A-Z][a-z]+-[0-9a-f]{6}\n(?:place .+\n)*over alone\n$/u,
    ),
  });

  await host.kill();
  await host.start({ ARTIST_KEY: "a-wrong-key" });
  expect(await status()).toBe(502);
}, 60_000);

test("an agent whose model stops answering finishes its picture, says so and leaves", async () => {
  const { host, visit } = await openHome();

  await host.kill();
  await host.start({ ARTIST_KEY: limitedKey });

  const ann = await visit("ann@example.org", 1280);

  await ready(ann);
  await ann.getByRole("button", { name: "Add agent" }).click();
  await expect
    .poll(() => ann.locator("#agent-problem").textContent(), { timeout: 20_000 })
    .toMatch(/^[A-Z][a-z]+ had to leave: the model did not answer\.$/u);
  expect(await byAgent(ann), "one whole picture").toBe(7);
  await expect.poll(() => ann.locator("#peers [data-peer]").count()).toBe(0);
}, 60_000);

test("an Undo that was not saved puts the agent's row back, and the next one takes all of it", async () => {
  const page = await openSharedPage(`
    const writer = "Pip-012345";
    const ink = JSON.stringify({ d: "M1 2L30 40", x: 0, y: 0, color: "red", width: 4, stroke: "s" });
    let marks = [{ id: "1", writer, ink }, { id: "2", writer: "Visitor-1", ink }];
    const peers = [{ tab: "a", writer, at: { x: 3, y: 4 }, color: "red", trail: [], isPaused: false }];
    const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
    let isFull = true;
    export async function openDrawing({ onChange }) {
      return { loaded: Promise.resolve(), state: () => state, marks: () => marks, unsaved: () => [],
        async saveAll(changes) {
          if (isFull) {
            isFull = false;
            throw new Error("too many unsaved changes");
          }
          const erased = new Set(changes.map(({ id }) => id));
          marks = marks.filter(({ id }) => !erased.has(id));
          onChange();
        },
        drags: () => new Map(), showDrag() {}, peers: () => peers, here: () => [], showPresence() {}, close() {} };
    }`);

  const refused = Promise.withResolvers<void>();

  await page.route("**/agents/stop", async (route) => {
    await refused.promise;
    await route.fulfill({ status: 204 });
  });

  const undo = page.getByRole("button", { name: "Undo everything Pip drew" });
  const problem = page.locator("#agent-problem");

  await page.getByRole("button", { name: "1 agent" }).click();
  await undo.click();
  await expect.poll(() => problem.textContent()).toBe("Couldn’t undo everything. Try again.");

  const stopped = page.waitForEvent("requestfinished");

  refused.resolve();
  await stopped;
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(resolve);
      }),
  );
  expect(await problem.textContent(), "after a Stop that worked").toBe(
    "Couldn’t undo everything. Try again.",
  );
  expect(await marks(page).count()).toBe(2);

  const [notice, open] = await Promise.all(
    [problem, page.locator("#agents")].map((one) => one.boundingBox()),
  );

  expect(notice?.y, "the open list does not cover it").toBeGreaterThan(
    (open?.y ?? 0) + (open?.height ?? 0),
  );

  await undo.click();
  await expect.poll(() => marks(page).count()).toBe(1);
  await expect.poll(() => undo.count()).toBe(0);
  expect(await page.locator("#agents:popover-open").count(), "the empty list closes").toBe(0);
});

test("the agent of somebody whom the owner removes stops drawing", async () => {
  const { host, visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const ben = await visit("ben@example.org", 1280);

  await Promise.all([ann, ben].map(ready));
  await draw(ben, 480);
  await expect.poll(() => marks(ann).count()).toBe(1);

  const writer = await marks(ann).first().getAttribute("data-writer");

  await ben.getByRole("button", { name: "Add agent" }).click();
  await expect.poll(() => byAgent(ann)).toBeGreaterThan(0);

  const owner = await ann.context().newPage();

  await owner.goto(`${host.origin}/owner?remove=${writer}`);
  await owner.getByRole("button", { name: "Remove this person" }).click();
  await expect
    .poll(() => ann.locator("#agents button:not([hidden])", { hasText: "Stop" }).count())
    .toBe(0);
  expect(await byAgent(ann), "it did not finish").toBeLessThan(21);
}, 60_000);

const inWindow = (page: Page) =>
  page.locator("#paper [data-mark]").evaluateAll((all) => {
    const boxes = all
      .filter((mark) => !mark.getAttribute("data-writer")?.startsWith("Visitor"))
      .map((mark) => mark.getBoundingClientRect());

    const seen = boxes.filter(
      ({ left, top, right, bottom }) =>
        left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight,
    );

    return { all: boxes.length, seen: seen.length };
  });

const viewOf = (page: Page) => page.locator("#paper").getAttribute("viewBox");

async function fill(page: Page) {
  const { width, height } = page.viewportSize() ?? expect.fail("no window");

  await page.mouse.move(2, 150);
  await page.mouse.down();
  await page.mouse.move(width - 2, height - 150, { steps: 8 });
  await page.mouse.up();
  await ready(page);
  await expect.poll(() => marks(page).count()).toBe(1);
}

test.each([
  ["a laptop", 1233, 861],
  ["a phone", 390, 844],
])(
  "on a full canvas on %s, whoever adds an agent sees it draw, and nobody else's view moves",
  async (_, width, height) => {
    const { visit } = await openHome();
    const ann = await visit("ann@example.org", width);
    const ben = await visit("ben@example.org", 1280);

    await ann.setViewportSize({ width, height });
    await Promise.all([ann, ben].map(ready));
    await fill(ann);

    const [before, other] = [await viewOf(ann), await viewOf(ben)];

    await ann.getByRole("button", { name: "Add agent" }).click();
    await expect.poll(async () => (await inWindow(ann)).seen).toBeGreaterThan(3);
    expect(await viewOf(ann)).not.toBe(before);

    await expect.poll(async () => (await inWindow(ann)).all, { timeout: 20_000 }).toBe(21);

    const { all, seen } = await inWindow(ann);

    expect(seen, "the last picture, at least").toBeGreaterThanOrEqual(all / 3);
    expect(await viewOf(ben)).toBe(other);
  },
  60_000,
);

test("the view stays where the person moves it, also while their agent draws elsewhere", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1233);

  await ready(ann);
  await fill(ann);
  await ann.getByRole("button", { name: "Add agent" }).click();
  await expect.poll(async () => (await inWindow(ann)).all).toBeGreaterThan(1);
  await ann.mouse.move(600, 400);
  await ann.mouse.wheel(0, 60);

  await ann.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve();
        });
      }),
  );

  const own = await viewOf(ann);

  await expect.poll(async () => (await inWindow(ann)).all, { timeout: 20_000 }).toBe(21);
  expect(await viewOf(ann)).toBe(own);
}, 60_000);

test("in a window with no room between the tools, the view stays where it is", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1233);

  await ann.setViewportSize({ width: 1233, height: 150 });
  await ready(ann);

  const before = await viewOf(ann);

  await ann.getByRole("button", { name: "Add agent" }).click();
  await expect.poll(async () => (await inWindow(ann)).all, { timeout: 20_000 }).toBe(21);
  expect(await viewOf(ann)).toBe(before);
}, 60_000);

test("the list closes when its last agent leaves without a stroke", async () => {
  const page = await openSharedPage(`
    const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
    let peers = [{ tab: "a", writer: "Pip-012345", at: { x: 3, y: 4 }, color: "red", trail: [], isPaused: false }];
    export async function openDrawing({ onChange }) {
      window.leave = () => { peers = []; onChange(); };
      return { loaded: Promise.resolve(), state: () => state, marks: () => [], unsaved: () => [],
        async saveAll() {}, drags: () => new Map(), showDrag() {}, peers: () => peers, here: () => [],
        showPresence() {}, close() {} };
    }`);

  const open = page.locator("#agents:popover-open");

  await page.getByRole("button", { name: "1 agent" }).click();
  await expect.poll(() => open.count()).toBe(1);
  await page.evaluate("window.leave()");
  await expect.poll(() => open.count()).toBe(0);
});

test("above the button the page says who draws, and the list says who is finished", async () => {
  const page = await openSharedPage(`
    const ink = JSON.stringify({ d: "M1 2L30 40", x: 0, y: 0, color: "red", width: 4, stroke: "s" });
    const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
    const marks = [{ id: "1", writer: "Moss-012345", ink }];
    const cursor = { at: { x: 3, y: 4 }, color: "red", trail: [], isPaused: false };
    let peers = [];
    export async function openDrawing({ onChange }) {
      window.come = (...writers) => {
        peers = writers.map((writer) => ({ ...cursor, tab: writer, writer }));
        onChange();
      };
      return { loaded: Promise.resolve(), state: () => state, marks: () => marks, unsaved: () => [],
        async saveAll() {}, drags: () => new Map(), showDrag() {}, peers: () => peers, here: () => [],
        showPresence() {}, close() {} };
    }`);

  const says = page.locator("#happening");

  const come = (...writers: ReadonlyArray<string>) =>
    page.evaluate(`window.come(...${JSON.stringify(writers)})`);

  await expect.poll(() => says.textContent()).toBe("Draw with friends and agents in real time.");
  await come("Visitor-012345", "Pip-012345");
  expect(await says.textContent()).toBe("Pip is drawing.");
  await come("Pip-012345", "Fern-012345");
  expect(await says.textContent()).toBe("Pip and Fern are drawing.");

  await page.getByRole("button", { name: "2 agents" }).click();
  expect(await page.locator("#agents li > span").allTextContents()).toEqual([
    "Fern · Drawing",
    "Pip · Drawing",
    "Moss · Finished",
  ]);

  await come("Pip-012345", "Fern-012345", "Juno-012345");
  expect(await says.textContent()).toBe("3 agents are drawing.");
  await come();
  expect(await says.textContent()).toBe("Draw with friends and agents in real time.");

  const list = page.locator("#drawers");

  expect(await list.textContent(), "a relay that names nobody").toBe("Agents");
  expect(await list.isVisible(), "the way to Undo").toBe(true);
});

test.each([
  [1280, 844],
  [900, 560],
  [844, 390],
  [600, 390],
  [390, 844],
  [360, 560],
])("at %i × %i the button covers neither the heart nor a tool", async (width, height) => {
  const { visit } = await openHome();
  const page = await visit("ann@example.org", 1280);

  await page.setViewportSize({ width, height });
  await ready(page);

  const covered = await page.evaluate(() => {
    const add = document.querySelector("#add-agent")?.getBoundingClientRect();

    return ["#origin", "#tools", "header .brand", "#share"].filter((selector) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();

      return (
        add === undefined ||
        box === undefined ||
        (add.left < box.right &&
          box.left < add.right &&
          add.top < box.bottom &&
          box.top < add.bottom)
      );
    });
  });

  expect(covered).toEqual([]);
});

test("the button comes with the drawing, not before it", async () => {
  const page = await openSharedPage(`
    const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
    const opened = Promise.withResolvers();
    window.openNow = opened.resolve;
    export async function openDrawing() {
      await opened.promise;
      return { loaded: Promise.resolve(), state: () => state, marks: () => [], unsaved: () => [],
        async saveAll() {}, drags: () => new Map(), showDrag() {}, peers: () => [], here: () => [],
        showPresence() {}, close() {} };
    }`);

  const add = page.locator("#add-agent");

  expect(await add.isVisible()).toBe(false);
  await page.evaluate("window.openNow()");
  await add.waitFor();
});

test("where there is room, zoom and links are always there, and elsewhere in the menu", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);

  await ready(ann);

  const menu = ann.getByRole("button", { name: "Canvas menu" });
  const zoomIn = ann.getByRole("button", { name: "Zoom in" });
  const size = ann.getByRole("button", { name: "Fit drawing" });

  expect(await menu.isVisible()).toBe(false);

  const share = await ann.locator("#share").boundingBox();

  expect((share?.x ?? 0) + (share?.width ?? 0), "Share is at the right without agents").toBe(1248);

  const before = await size.textContent();
  await zoomIn.click();
  await expect.poll(() => size.textContent()).not.toBe(before);

  for (const width of [1280, 1080]) {
    await ann.setViewportSize({ width, height: 844 });

    const bar = ann.locator("#options > *");
    const starts = await bar.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().x));

    expect(starts, "Tab goes from left to right").toEqual(
      starts.toSorted((one, other) => one - other),
    );

    const ends = await ann.locator("#options > *, .sdk").evaluateAll((all) =>
      all
        .map((one) => one.getBoundingClientRect())
        .toSorted((one, other) => one.x - other.x)
        .map(({ left, right }) => [left, right] as const),
    );

    for (const [index, [left]] of ends.entries()) {
      expect(left, `at ${width}`).toBeGreaterThan(ends[index - 1]?.[1] ?? 0);
    }
  }

  const clips = await ann.locator("#options").evaluate((bar) => getComputedStyle(bar).overflow);

  expect(clips, "the bar cuts no focus outline off").toBe("visible");

  await ann.setViewportSize({ width: 1000, height: 844 });
  expect(await zoomIn.isVisible()).toBe(false);
  await menu.click();
  expect(await zoomIn.isVisible()).toBe(true);
});

test("an agent that has left is not counted, and its strokes can still be undone", async () => {
  const page = await openSharedPage(`
    const ink = JSON.stringify({ d: "M1 2L30 40", x: 0, y: 0, color: "red", width: 4, stroke: "s" });
    const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true, you: "Visitor-01234567" };
    const marks = [{ id: "1", writer: "Moss-012345", ink }];
    const here = [state.you];
    let peers = [{ tab: "a", writer: "Pip-012345", at: { x: 3, y: 4 }, color: "red", trail: [], isPaused: false }];
    export async function openDrawing({ onChange }) {
      window.leave = () => { peers = []; onChange(); };
      return { loaded: Promise.resolve(), state: () => state, marks: () => marks, unsaved: () => [],
        async saveAll() {}, drags: () => new Map(), showDrag() {}, peers: () => peers, here: () => here,
        showPresence() {}, close() {} };
    }`);

  const who = page.locator("#drawers");
  const rows = page.locator("#agents li > span");

  await expect.poll(() => who.textContent()).toBe("1 person · 1 agent");
  await who.click();
  expect(await rows.allTextContents()).toEqual(["Pip · Drawing", "You", "Moss · Finished"]);
  await page.evaluate("window.leave()");
  await expect.poll(() => who.textContent()).toBe("1 person");
  expect(await rows.allTextContents()).toEqual(["You", "Moss · Finished"]);
  expect(await page.getByRole("button", { name: "Undo everything Moss drew" }).isVisible()).toBe(
    true,
  );
});

test("the page says who is here, also when nobody moves", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const who = ann.locator("#drawers");

  await ready(ann);
  expect(await who.isVisible(), "alone").toBe(false);

  const ben = await visit("ben@example.org", 1280);

  await ready(ben);
  await expect.poll(() => who.textContent()).toBe("2 people");
  await who.click();

  const names = await ann.locator("#agents li").allTextContents();

  expect(names).toEqual(["You", expect.stringMatching(/^[A-Z][a-z]+ [A-Z][a-z]+$/u)]);
  await ben.context().close();
  await expect.poll(() => who.isVisible()).toBe(false);
  expect(await ann.locator("#agents:popover-open").count()).toBe(0);
});

test("a person pauses the own agent, sees that it is paused, and lets it go on", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const ben = await visit("ben@example.org", 1280);

  await Promise.all([ann, ben].map(ready));

  const pause = ann.locator("#pause-agent");

  expect(await pause.isVisible(), "before an agent is here").toBe(false);
  await ann.getByRole("button", { name: "Add agent" }).click();
  await expect.poll(() => pause.textContent()).toMatch(/^Pause [A-Z][a-z]+$/u);
  await pause.click();
  await expect.poll(() => pause.textContent()).toMatch(/^Resume [A-Z][a-z]+$/u);

  for (const page of [ann, ben]) {
    await expect
      .poll(() => page.locator("#happening").textContent())
      .toMatch(/^[A-Z][a-z]+ is paused\.$/u);
  }

  expect(await ben.locator("#pause-agent").isVisible(), "for somebody else").toBe(false);

  await pause.click();

  const before = await byAgent(ben);

  await expect.poll(() => byAgent(ben)).toBeGreaterThan(before);
  await pause.click();
  await expect.poll(() => pause.textContent()).toMatch(/^Resume /u);

  const paused = await byAgent(ben);

  await ann.reload();
  await expect
    .poll(() => byAgent(ben), { message: "it goes on after a reload", timeout: 15_000 })
    .toBeGreaterThan(paused + 1);
});

test("the button for a pause says what the agent does, whatever gets lost or comes late", async () => {
  const { visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);

  await ready(ann);
  await ann.evaluate(() => {
    const ask = globalThis.fetch;

    globalThis.fetch = async (...asked) => {
      const answer = await ask(...asked);

      if (asked[0] !== "/agents/add" || answer.body === null) {
        return answer;
      }

      const reader = answer.body.pipeThrough(new TextDecoderStream()).getReader();

      const cut = new ReadableStream<string>({
        async pull(out) {
          const { value = "" } = await reader.read();

          out.enqueue(value);

          if (value.includes("name ")) {
            out.error(new Error("the line is down"));
          }
        },
      });

      return new Response(cut.pipeThrough(new TextEncoderStream()));
    };
  });

  const pause = ann.locator("#pause-agent");

  const says = (word: string) =>
    expect
      .poll(() => pause.textContent(), { timeout: 15_000 })
      .toMatch(new RegExp(`^${word} `, "u"));

  const lose = (kind: "abort" | "late" | "stuck", what = "pause") =>
    ann.route(`**/agents/${what}`, async (route) => {
      if (kind === "stuck") {
        return;
      }

      if (kind === "late") {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1000);
        });
      }

      await (kind === "abort" ? route.abort() : route.continue());
    });

  await ann.getByRole("button", { name: "Add agent" }).click();
  await says("Pause");
  await pause.click();
  await says("Resume");
  await lose("abort");
  await says("Pause");
  expect(await pause.isVisible(), "the answer to Add agent was cut off").toBe(true);

  await ann.unroute("**/agents/pause");
  await pause.click();
  await says("Resume");

  const renewal = ann.waitForRequest("**/agents/pause");

  await lose("late");
  await renewal;
  await pause.click();
  await says("Pause");

  const before = await byAgent(ann);

  await new Promise<void>((resolve) => {
    setTimeout(resolve, 2000);
  });
  expect(await pause.textContent(), "a late renewal pauses nothing").toMatch(/^Pause /u);
  expect(await byAgent(ann)).toBeGreaterThan(before);

  await ann.unroute("**/agents/pause");
  await pause.click();
  await says("Resume");
  await lose("abort", "resume");
  await pause.click();
  await expect
    .poll(() => ann.locator("#agent-problem").textContent())
    .toContain("Couldn’t resume the agent");
  await ann.waitForRequest("**/agents/pause", { timeout: 2 * pausedMs });

  await ann.unroute("**/agents/resume");

  const stuck = ann.waitForRequest("**/agents/pause");

  await lose("stuck");
  await stuck;
  await pause.click();
  await says("Pause");
  await expect.poll(() => pause.isEnabled(), { message: "a stuck renewal" }).toBe(true);
}, 90_000);
