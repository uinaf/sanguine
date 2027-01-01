import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { assertionFor, openRestricted } from "./restricted-host.ts";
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

  const add = async (asked: Partial<Parameters<typeof host.ask>[1]> = {}) =>
    (
      await host.ask("/agents/add", {
        ...{ method: "POST", signed, cookie, body, headers: { Origin: host.origin } },
        ...asked,
      })
    ).status;

  expect(await add({ headers: { Origin: "https://example.com" } })).toBe(403);
  expect(await add({ cookie: "" })).toBe(403);
  expect(await add({ body: '{"x":0}' })).toBe(400);
  expect(await add()).toBe(200);

  await host.kill();
  await host.start({ ARTIST_KEY: "a-wrong-key" });
  expect(await add()).toBe(502);
}, 60_000);
