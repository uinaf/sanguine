import type { Page } from "playwright";
import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, openRestricted, visit } from "./restricted-host.ts";
import type { Restricted } from "./restricted-page.ts";

declare const restricted: Restricted;

const [ann, ben] = ["ann@example.org", "ben@example.org"];
const inkOf = (x: number) => JSON.stringify({ d: "M0 0L90 90", x, y: 0, width: 4, color: "white" });
const [rude, good] = [inkOf(7), inkOf(300)];

const draw = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    restricted.canvas = await restricted.open();

    return restricted.canvas.you() ?? "";
  });

const sees = (page: Page, wanted: ReadonlyArray<string>) =>
  expect
    .poll(() => page.evaluate(() => restricted.canvas?.marks().filter(Boolean).toSorted()), {
      timeout: 20_000,
    })
    .toEqual(wanted.toSorted());

test("the owner hides a mark from open pages and newcomers, and shows it again", async () => {
  const host = await openRestricted();
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const owner = await visit(browser, host.origin, assertionFor(ann));
  const other = await visit(browser, host.origin, assertionFor(ben));
  const name = await draw(other);

  for (const ink of [rude, good]) {
    expect(await other.evaluate((text) => restricted.canvas?.save(text), ink)).toBe("saved");
  }

  await owner.goto(`${host.origin}/owner/marks`);
  await owner
    .getByRole("link", { name: `A mark by ${name}` })
    .filter({ has: owner.locator('path[transform="translate(7 0)"]') })
    .click();
  await expect.poll(() => owner.getByText(name).count()).toBe(1);
  await owner.getByRole("button", { name: "Hide it from everybody" }).click();
  await owner.getByRole("button", { name: "Show again" }).waitFor();
  await sees(other, [good]);

  await host.kill();
  await host.start();

  const late = await visit(browser, host.origin, assertionFor(ben));
  const received: Array<string> = [];

  late.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      received.push(Buffer.from(payload).toString("latin1"));
    });
  });
  await draw(late);
  await sees(late, [good]);
  expect(received.join("")).toContain(good);
  expect(received.join("")).not.toContain(rude);

  await owner.reload();
  await owner.getByRole("button", { name: "Show again" }).click();
  await expect.poll(() => owner.getByRole("link", { name: "A mark by" }).count()).toBe(2);
  await sees(other, [rude, good]);
  await sees(late, [rude, good]);
}, 60_000);

async function openDeaf() {
  const { ask, origin } = await openRestricted(undefined, undefined, "deaf-worker.ts");
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const owner = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));

  await draw(other);
  expect(await other.evaluate((text) => restricted.canvas?.save(text), rude)).toBe("saved");

  return {
    ...{ ask, origin, owner, other },
    hears: async (when: "always" | "until it hides" | "never") => {
      expect((await ask(`/test/hears?${new URLSearchParams({ when })}`)).status).toBe(200);
    },
    position: async () =>
      parse(object({ position: number() }), JSON.parse((await ask("/test/reached")).text)).position,
  };
}

test("a mark that open pages can still show is not called hidden, and trying again empties it once", async () => {
  const { origin, owner, other, hears, position } = await openDeaf();

  await owner.goto(`${origin}/owner/marks`);
  await owner.getByRole("link", { name: "A mark by" }).click();
  await hears("until it hides");

  const before = await position();
  const answered = owner.waitForResponse((answer) => answer.url().endsWith("/owner/hide"));

  const clicked = owner.getByRole("button", { name: "Hide it from everybody" }).click();

  expect((await answered).status()).toBe(303);
  await hears("always");
  await clicked;

  for (const reload of [false, true]) {
    if (reload) {
      await owner.reload();
    }

    await owner.getByText("open pages can still show it").waitFor();
    expect(await owner.getByRole("button", { name: "Show again" }).count()).toBe(0);
  }

  await sees(other, [rude]);
  expect(await position(), "nothing is saved yet").toBe(before);

  const again = await owner.context().newPage();

  await again.goto(`${origin}/owner/marks`);

  await Promise.all(
    [owner, again].map((page) => page.getByRole("button", { name: "Try again" }).click()),
  );

  for (const page of [owner, again]) {
    await page.getByRole("button", { name: "Show again" }).waitFor();
    await sees(other, []);
    expect(await position(), "one edit, although two pages asked").toBe(before + 1);
  }
}, 60_000);

test("the owner hears that the drawing does not answer, and nothing is hidden", async () => {
  const { ask, origin, owner, other, hears } = await openDeaf();

  await owner.goto(`${origin}/owner/marks`);
  await owner.getByRole("link", { name: "A mark by" }).click();
  await hears("never");

  const late = await owner.context().newPage();
  const opened = late.goto(`${origin}/owner/marks`);
  const answered = owner.waitForResponse((answer) => answer.url().endsWith("/owner/hide"));
  const clicked = owner.getByRole("button", { name: "Hide it from everybody" }).click();

  const asked = Date.now();

  const second = owner.context().request.post(`${origin}/owner/hide`, {
    form: { mark: new URL(owner.url()).searchParams.get("mark") ?? "" },
    headers: { Origin: origin },
    ...{ maxRedirects: 0 },
  });

  expect((await opened)?.status()).toBe(503);
  expect((await answered).status()).toBe(303);
  expect((await second).status()).toBe(303);
  expect(Date.now() - asked, "nobody waits for two").toBeLessThan(15_000);
  await late.getByText("The drawing did not answer").waitFor();
  await hears("always");
  await clicked;
  await owner.getByText("Tap a mark to hide it").waitFor();

  const gone = { method: "POST", signed: assertionFor(ann), headers: { Origin: origin } };

  expect(await ask("/owner/hide", gone), "a mark that is gone").toMatchObject({
    status: 303,
    headers: { location: `${origin}/owner/marks` },
  });
  expect(await owner.getByRole("heading", { name: "Hidden" }).count()).toBe(0);
  await sees(other, [rude]);
}, 60_000);
