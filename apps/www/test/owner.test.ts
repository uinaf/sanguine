import type { Browser, Page } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, cookieIn, openRestricted, upgrade, visit } from "./restricted-host.ts";
import type { Restricted } from "./restricted-page.ts";

declare const restricted: Restricted;

const [ann, ben] = ["ann@example.org", "ben@example.org"];

async function launch(): Promise<Browser> {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  return browser;
}

const draw = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    restricted.canvas = await restricted.open();

    return restricted.canvas.you() ?? "";
  });

const marks = (page: Page) => page.evaluate(() => restricted.canvas?.marks().toSorted());

const save = (page: Page, ink: string) =>
  page.evaluate((text) => restricted.canvas?.save(text), ink);

const state = (page: Page) => page.evaluate(() => restricted.canvas?.state());

const sees = (page: Page, wanted: ReadonlyArray<string>) =>
  expect.poll(() => marks(page), { timeout: 20_000 }).toEqual(wanted);

test("the owner removes a person from every browser, for good, and can let them back in", async () => {
  const host = await openRestricted();
  const browser = await launch();
  const owner = await visit(browser, host.origin, assertionFor(ann));
  const first = await visit(browser, host.origin, assertionFor(ben));
  const second = await visit(browser, host.origin, assertionFor(ben));

  await draw(owner);
  const name = await draw(first);

  await draw(second);
  expect(await save(first, "before")).toBe("saved");
  await sees(owner, ["before"]);
  await sees(second, ["before"]);

  const people = await owner.context().newPage();

  await people.goto(`${host.origin}/owner`);
  await people.getByRole("listitem").filter({ hasText: name }).getByText("Remove…").click();
  await people.getByRole("button", { name: "Remove this person" }).click();
  await people.getByText("Removed.").waitFor();

  expect(await save(owner, "secret")).toBe("saved");

  for (const page of [first, second]) {
    await expect.poll(() => state(page)).toMatchObject({ state: "saved", why: "no_access" });
    expect(await marks(page)).toEqual(["before"]);
  }

  await first.evaluate(() => void restricted.canvas?.save("after"));
  await expect.poll(() => state(first)).toMatchObject({ state: "on_this_device", waiting: 1 });

  const signed = assertionFor(ben);
  const all = await first.context().cookies();
  const cookie = all.map((each) => `${each.name}=${each.value}`).join("; ");

  await host.kill();
  await host.start();

  for (const asked of [{ signed }, { cookie }]) {
    expect(await host.ask("/", asked)).toMatchObject({
      status: 403,
      text: expect.stringContaining("owner has removed"),
    });
  }

  for (const path of ["/presence", "/sanguine/canvas/drawing"]) {
    expect((await host.ask(path, { cookie, headers: upgrade(host.origin) })).status).toBe(403);
  }

  await owner.reload();
  await draw(owner);
  await sees(owner, ["before", "secret"]);
  await people.reload();
  await people.getByRole("button", { name: "Let back in" }).click();
  await people.getByText("Remove…").waitFor();
  await first.reload();
  expect(await draw(first)).toBe(name);
  await sees(owner, ["after", "before", "secret"]);
  await sees(first, ["after", "before", "secret"]);
}, 60_000);

test("a drawing that does not answer keeps nobody connected, and the owner hears it", async () => {
  const { origin } = await openRestricted(undefined, undefined, "stuck-worker.ts");
  const browser = await launch();
  const owner = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));
  const name = await draw(other);

  const opened = await other.evaluateHandle(async () => {
    const socket = new WebSocket("/presence");

    const closed = new Promise<number>((resolve) => {
      socket.addEventListener("close", () => {
        resolve(Date.now());
      });
    });

    await new Promise((resolve) => {
      socket.addEventListener("open", resolve);
    });

    return { closed };
  });

  await owner.goto(`${origin}/owner?remove=${name}`);

  const began = Date.now();

  await owner.getByRole("button", { name: "Remove this person" }).click();
  await owner.getByText("Try again").waitFor();

  const closed = await opened.evaluate((cursor) => cursor.closed);

  expect(closed - began, "the cursor does not wait for the drawing").toBeLessThan(5000);
  await expect.poll(() => state(other)).toMatchObject({ why: "offline" });
}, 30_000);

test("only the owner has the page, and only the own origin can use it", async () => {
  const { origin, ask } = await openRestricted();
  const [owner, other] = [assertionFor(ann), assertionFor(ben)];
  const mine = cookieIn((await ask("/", { signed: owner })).headers["set-cookie"]);

  await ask("/", { signed: other });

  const { text } = await ask("/owner", { signed: owner });
  const names = text.match(/Visitor-[a-f0-9]{8}/gu) ?? [];

  expect(new Set(names).size).toBe(2);
  expect(mine).not.toBe("");

  const action = { method: "POST", headers: { Origin: origin } };

  expect((await ask("/owner", { signed: other })).status).toBe(404);
  expect((await ask("/owner/remove", { ...action, signed: other })).status).toBe(405);
  expect((await ask("/owner/remove", { method: "POST", signed: owner })).status).toBe(403);
  expect((await ask("/owner/remove", { signed: owner })).status).toBe(405);
  expect((await ask("/owner/remove", { ...action, signed: owner })).status).toBe(404);
});

test("without an owner, nobody has the page", async () => {
  const { ask } = await openRestricted("OWNER");

  expect((await ask("/owner", { signed: assertionFor(ann) })).status).toBe(404);
  expect((await ask("/", { signed: assertionFor(ann) })).status).toBe(200);
});
