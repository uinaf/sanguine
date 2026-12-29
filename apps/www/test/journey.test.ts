import { join } from "node:path";
import type { Page, WebSocketRoute } from "playwright";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

async function line(page: Page, y: number) {
  await page.mouse.move(90, y);
  await page.mouse.down();
  await page.mouse.move(160, y + 20, { steps: 5 });
  await page.mouse.up();
}

test("one phone goes offline while a peer draws, then undoes Pip and replays without losing either visitor's ink", async () => {
  vi.stubEnv("NODE_ENV", "production");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"), "offline");
  await using room = await rehearsal(join(dir.path, "room.db"), html, assets);
  await using browser = await launchBrowser();
  await using phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  phone.setDefaultTimeout(10_000);
  const sockets = new Set<WebSocketRoute>();
  let offline = false;
  await phone.routeWebSocket("**/*", async (socket) => {
    if (offline) {
      await socket.close();

      return;
    }

    sockets.add(socket);
    socket.connectToServer();
  });
  const first = await phone.newPage();
  const peer = await browser.newPage();
  peer.setDefaultTimeout(10_000);
  const ann = await joinRoom(first, room.url);
  const ben = await joinRoom(peer, room.url);
  expect(ann).not.toBe(ben);
  await expect
    .poll(() =>
      first.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
    )
    .toBe("activated");
  await line(first, 220);
  await expect.poll(() => picture(peer)).toMatchObject([{ writer: ann }]);
  const [original] = await picture(peer);
  await first.locator("#menu").click();
  await first.getByRole("button", { name: "Summon artist" }).click();
  await first.getByRole("button", { name: "Pip", exact: true }).click();
  await first.getByRole("button", { name: /^Undo Pip/u }).waitFor();

  const feather =
    (await picture(first)).find((mark) => mark.writer === "Pip") ?? expect.fail("Pip left no ink");

  await peer.locator('[data-tool="select"]').click();
  const selected = peer.locator(`[data-mark="${feather.id}"]`);
  await selected.press("Enter");
  await selected.press("Shift+ArrowRight");
  const moved = { ...feather, writer: ben, ink: { ...feather.ink, x: feather.ink.x + 10 } };
  await expect.poll(() => picture(first)).toContainEqual(moved);
  await peer.locator('[data-tool="pen"]').click();
  await first.keyboard.press("Escape");
  offline = true;
  await phone.setOffline(true);
  await Promise.all([...sockets].map((socket) => socket.close()));
  await first.getByText("Offline", { exact: true }).waitFor();
  await line(first, 300);
  await first.locator('#save[title="Changes waiting on this device."]').waitFor();

  const pending =
    (await picture(first)).find((mark) => mark.writer === ann && mark.id !== original?.id) ??
    expect.fail("Missing offline stroke");

  await first.close();
  await line(peer, 360);

  const other = async () =>
    (await picture(peer)).filter((mark) => mark.writer === ben && mark.id !== feather.id);

  await expect.poll(other).toHaveLength(1);
  await peer
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  await expect.poll(async () => (await other())[0]?.id).toMatch(/^[0-9a-f]{32}$/u);
  const [live] = await other();
  const beforeRecovery = await picture(peer);
  const back = await phone.newPage();
  expect((await back.goto(room.url))?.fromServiceWorker()).toBe(true);
  await back.getByText("Offline", { exact: true }).waitFor();
  offline = false;
  await phone.setOffline(false);
  await back.getByRole("button", { name: "Check unsaved edits" }).click();
  await back.getByRole("heading", { name: "Add stroke · Never sent" }).waitFor();
  back.once("dialog", (dialog) => dialog.accept());
  await back.getByRole("button", { name: "Send this edit" }).click();
  await expect
    .poll(async () => (await picture(peer)).filter((mark) => mark.writer === ann))
    .toHaveLength(2);
  await back.reload();
  await back.getByText("Saved", { exact: true }).waitFor();
  const beforeUndo = await picture(back);
  expect(beforeUndo).toHaveLength(beforeRecovery.length + 1);
  await back.locator("#menu").click();
  await back.getByRole("button", { name: /^Undo Pip/u }).click();
  await expect.poll(() => picture(peer)).toHaveLength(4);
  const kept = await picture(peer);
  expect(kept).toEqual(
    expect.arrayContaining([
      original,
      moved,
      live,
      expect.objectContaining({ writer: ann, ink: pending.ink }),
    ]),
  );
  await expect.poll(() => picture(back)).toEqual(kept);
  const fresh = await browser.newPage();
  await joinRoom(fresh, room.url);
  await expect.poll(() => picture(fresh)).toEqual(kept);
  await fresh.locator("#menu").click();
  await fresh.getByRole("button", { name: "Replay", exact: true }).click();
  const slider = fresh.getByRole("slider", { name: "Replay position" });
  const head = Number(await slider.getAttribute("max"));
  await fresh.getByText(`Replay · ${head}`, { exact: true }).waitFor();
  expect(await picture(fresh)).toEqual(kept);

  for (const [index, expected] of [beforeUndo, beforeRecovery].entries()) {
    await slider.press("ArrowLeft");
    await fresh.getByText(`Replay · ${head - index - 1}`, { exact: true }).waitFor();
    expect(await picture(fresh)).toEqual(expected);
  }

  await slider.press("Home");
  await fresh.getByText("Replay · 0", { exact: true }).waitFor();
  await line(peer, 410);
  await expect.poll(() => picture(back)).toHaveLength(5);
  expect(await picture(fresh)).toEqual([]);
  await fresh.getByRole("button", { name: "Return to live" }).click();
  const latest = await picture(back);
  await expect.poll(() => picture(fresh)).toEqual(latest);
  expect(await picture(peer)).toEqual(latest);
});
