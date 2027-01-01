import type { Page } from "playwright";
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
    .first()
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
