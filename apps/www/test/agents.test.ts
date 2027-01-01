import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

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

  const cursor = ben.locator("#peers [data-peer] text").filter({ hasText: /^[A-Z][a-z]+$/u });

  await cursor.first().waitFor();
  await ben.locator("#peers polyline:not([points=''])").first().waitFor({ state: "attached" });
  await expect.poll(() => byAgent(ben)).toBeGreaterThan(0);

  await draw(ben, 480);
  await ready(ben);
  await expect.poll(() => byAgent(ann), { timeout: 20_000 }).toBeGreaterThan(8);

  await ann.reload();
  await ready(ann);
  await ann.getByRole("button", { name: "1 agent" }).click();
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
  const rows = ann.locator("#agents li");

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

  await ann.getByRole("button", { name: "4 agents" }).click();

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
    text: expect.stringMatching(/^[A-Z][a-z]+-[0-9a-f]{6}\nalone$/u),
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
    const peers = [{ tab: "a", writer, at: { x: 3, y: 4 }, color: "red", trail: [] }];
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
        drags: () => new Map(), showDrag() {}, peers: () => peers, showPresence() {}, close() {} };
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
