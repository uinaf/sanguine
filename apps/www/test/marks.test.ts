import type { Page } from "playwright";
import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { marksPage } from "../worker/marks-page.ts";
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
  const received = listen(late);

  await draw(late);
  await sees(late, [good]);
  expect(received.join("")).toContain(good);
  expect(received.join("")).not.toContain(rude);

  await owner.reload();
  await owner.getByRole("button", { name: "Show again" }).click();
  await expect.poll(() => owner.getByRole("link", { name: `A mark by ${name}` }).count()).toBe(2);
  await sees(other, [rude, good]);
  await sees(late, [rude, good]);
}, 60_000);

function listen(page: Page): ReadonlyArray<string> {
  const received: Array<string> = [];

  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      received.push(Buffer.from(payload).toString("latin1"));
    });
  });

  return received;
}

test("no ink keeps the owner from the other marks", async () => {
  const marks = [
    { id: "far", ink: inkOf(1e9), writer: "a" },
    {
      id: "odd",
      ink: JSON.stringify({ ...JSON.parse(good), d: "M1e1 .5.5L1.5.5-3 2" }),
      writer: "b",
    },
    { id: "endless", ink: JSON.stringify({ ...JSON.parse(good), d: "M0 0L1e999 2" }), writer: "c" },
    { id: "text", ink: "<b>rude</b>", writer: "<i>d</i>" },
  ];

  const text = await marksPage(marks, [], null).text();
  const box = /viewBox="(?<box>[^"]*)"/u.exec(text)?.groups?.["box"] ?? "";

  expect(box.split(" ").map(Number).every(Number.isFinite), box).toBe(true);
  expect(text).not.toMatch(/<b>rude|<i>/u);

  for (const { id } of marks) {
    expect(text).toContain(`<li><a href="/owner/marks?mark=${id}">`);
    expect(await marksPage(marks, [], id).text()).toContain("Hide it from everybody");
  }
});

async function openDeaf() {
  const { ask, origin } = await openRestricted(undefined, undefined, "deaf-worker.ts");
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const owner = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));

  await draw(other);
  expect(await other.evaluate((text) => restricted.canvas?.save(text), rude)).toBe("saved");

  return {
    ...{ ask, browser, origin, owner, other },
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

  await owner.getByRole("button", { name: "Hide it from everybody" }).click();
  await owner.getByText("may not have reached everybody").waitFor();
  await hears("always");
  await owner.getByRole("link", { name: "Try again" }).click();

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
  const clicked = owner.getByRole("button", { name: "Hide it from everybody" }).click();

  const asked = Date.now();

  const second = owner.context().request.post(`${origin}/owner/hide`, {
    form: { mark: new URL(owner.url()).searchParams.get("mark") ?? "" },
    headers: { Origin: origin },
    ...{ maxRedirects: 0 },
  });

  expect((await opened)?.status()).toBe(503);
  expect((await second).status()).toBe(503);
  expect(Date.now() - asked, "nobody waits for two").toBeLessThan(15_000);
  await clicked;

  for (const page of [late, owner]) {
    await page.getByText("The drawing did not answer").waitFor();
  }

  await hears("always");
  await owner.getByRole("link", { name: "Try again" }).click();
  await owner.getByText("Tap a mark to hide it").waitFor();

  const gone = { method: "POST", signed: assertionFor(ann), headers: { Origin: origin } };

  expect(await ask("/owner/hide", gone), "a mark that is gone").toMatchObject({
    status: 303,
    headers: { location: `${origin}/owner/marks` },
  });
  expect(await owner.getByRole("heading", { name: "Hidden" }).count()).toBe(0);
  await sees(other, [rude]);
}, 60_000);

test("a mark that is hidden again before it was shown to everybody goes to no newcomer", async () => {
  const { browser, origin, owner, other, hears } = await openDeaf();

  const hide = async () => {
    await owner.goto(`${origin}/owner/marks`);
    await owner.getByRole("link", { name: "A mark by" }).first().click();
    await owner.getByRole("button", { name: "Hide it from everybody" }).click();
    await owner.getByRole("button", { name: "Show again" }).waitFor();
  };

  await hide();
  await sees(other, []);
  await hears("until it hides");
  await owner.getByRole("button", { name: "Show again" }).click();
  await owner.getByText("may not have reached everybody").waitFor();
  await hears("always");
  await expect
    .poll(() => other.evaluate((ink) => restricted.canvas?.rewrite("", ink), rude))
    .toBe("saved");

  await hide();
  await sees(other, []);

  const late = await visit(browser, origin, assertionFor(ben));
  const received = listen(late);

  await draw(late);
  await sees(late, []);
  expect(received.join("")).not.toBe("");
  expect(received.join("")).not.toContain(rude);
}, 60_000);
