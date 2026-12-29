import { rename } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Page } from "playwright";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { rehearsal } from "../../../lab/multi/server.ts";
import { archiveStopped } from "../../../lab/multi/rollover.ts";
import { picture } from "./website-drawing.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";

test("a closed tab can discard an offline move after the owner removes the stroke", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  const file = join(dir.path, "drawing.db");
  await using room = await rehearsal(file, html, assets);
  await using browser = await chromium.launch();
  await using context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const ann = await browser.newPage();
  const ben = await context.newPage();
  await joinRoom(ann, room.url);
  await joinRoom(ben, room.url);
  const stroke = (await draw(ann, ben, 1))[0] ?? expect.fail();
  await ann.locator('[data-tool="select"]').click();
  await ann.mouse.click(157, 247);
  await ann.locator("#menu").click();
  await ann.getByRole("button", { name: "Report selected stroke" }).click();
  await ann.getByText("Stroke reported.", { exact: true }).waitFor();
  const history = String(room.reports()[0]?.["history"]);
  await room[Symbol.asyncDispose]();
  await ben.getByText("Offline", { exact: true }).waitFor();
  await ben.locator('[data-tool="select"]').click();
  await ben.mouse.click(157, 247);
  await ben.locator('#paper [aria-pressed="true"]').press("Shift+ArrowRight");
  await ben.locator('#save[title="Changes waiting on this device."]').waitFor();
  expect((await picture(ben))[0]?.ink.x).toBe(stroke.ink.x + 10);
  await ben.close();
  await using live = await rehearsal(file, html, assets, room.port);
  expect(await live.removeInk(history, stroke.id)).toBe(true);
  const reopened = await context.newPage();
  await reopened.goto(live.url);
  await reopened.getByRole("button", { name: "Check unsaved edits" }).click();
  const dialog = reopened.locator("dialog[open]");
  await dialog.getByText("This stroke was removed. You can discard the local edit.").waitFor();
  expect(await dialog.locator("svg").count()).toBe(0);
  expect(await dialog.getByText("Send this edit").count()).toBe(0);
  expect(await dialog.locator("h2").textContent()).toBe("Change stroke · Never sent");
  reopened.once("dialog", (prompt) => prompt.accept());
  await dialog.getByText("Discard this edit").click();
  await dialog.getByText("Saved", { exact: true }).waitFor();
  await reopened.reload();
  await reopened.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(reopened)).toEqual([]);
  expect(await reopened.getByRole("button", { name: "Check unsaved edits" }).count()).toBe(0);
});

test("removed ink stays out of a fresh join and the original journal survives restart", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  const file = join(dir.path, "drawing.db");
  await using room = await rehearsal(file, html, assets);
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const positions: Array<number> = [];
  ann.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (Buffer.isBuffer(payload)) {
        const message = decodeClientMessage(payload);

        if (message.ok && message.value.kind.case === "hello") {
          positions.push(message.value.kind.value.position);
        }
      }
    }),
  );
  ben.setDefaultTimeout(8000);
  await joinRoom(ann, room.url);
  await joinRoom(ben, room.url);
  const [stroke] = await draw(ann, ben, 1);

  if (!stroke?.ink.d) {
    expect.fail();
  }

  await ben.locator('[data-tool="select"]').click();
  await ben.mouse.click(157, 247);
  await ben.locator("#menu").click();
  await ben.getByRole("button", { name: "Report selected stroke" }).click();
  await ben.getByText("Stroke reported.", { exact: true }).waitFor();
  const history = String(room.reports()[0]?.["history"]);
  await ann.mouse.move(110, 350);
  await ann.mouse.down();
  await ann.mouse.move(175, 360);
  await ann.mouse.up();
  await expect.poll(async () => (await picture(ben)).length).toBe(2);
  const kept = (await picture(ben)).filter((mark) => mark.id !== stroke.id);
  const release = Promise.withResolvers<void>();
  let reconnects = 0;
  await ann.route("**/profile/removed", async (route) => {
    if (++reconnects === 2) {
      await release.promise;
    }

    await route.continue();
  });
  expect(await room.removeInk("other", stroke.id)).toBe(false);
  expect(await room.removeInk(history, stroke.id)).toBe(true);

  try {
    await expect.poll(() => reconnects, { timeout: 4000 }).toBe(2);
    expect(await picture(ann)).toEqual(kept);
  } finally {
    release.resolve();
  }

  const fresh = await browser.newPage();
  const received: Array<Buffer> = [];
  fresh.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => received.push(Buffer.from(payload))),
  );
  await joinRoom(fresh, room.url);
  await fresh.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  expect(await picture(fresh)).toEqual(kept);
  await expect.poll(() => picture(ann)).toEqual(kept);
  await expect.poll(() => picture(ben)).toEqual(kept);
  await expect.poll(() => positions).toEqual([0, 0]);
  await ann.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  expect(
    await ann.evaluate(
      async (history) =>
        (
          await fetch("/undo/1", {
            method: "POST",
            headers: { "X-Canvas-History": history },
          })
        ).status,
      history,
    ),
  ).toBe(410);
  await fresh.mouse.move(95, 300);
  await fresh.mouse.down();
  await fresh.mouse.move(125, 310);
  await fresh.mouse.up();
  await expect.poll(async () => (await picture(ben)).length).toBe(2);
  const remaining = await picture(ben);
  expect(remaining[0]?.id).not.toBe(stroke.id);
  await expect.poll(() => picture(ann)).toEqual(remaining);
  await room[Symbol.asyncDispose]();
  await using next = await rehearsal(file, html, assets, room.port);
  await joinRoom(fresh, next.url);
  expect(await picture(fresh)).toEqual(remaining);
  await fresh.locator("#menu").click();
  await fresh.getByRole("button", { name: "Replay", exact: true }).click();
  await fresh.getByText("Replay · 3", { exact: true }).waitFor({ timeout: 8000 });
  expect(await picture(fresh)).toEqual(remaining);
  await fresh.getByRole("slider", { name: "Replay position" }).press("ArrowLeft");
  await fresh.getByText("Replay · 2", { exact: true }).waitFor({ timeout: 8000 });
  expect(await picture(fresh)).toEqual(kept);
  await fresh.getByRole("slider", { name: "Replay position" }).press("ArrowLeft");
  await fresh.getByText("Replay · 1", { exact: true }).waitFor({ timeout: 8000 });
  expect(await picture(fresh)).toEqual([]);
  expect(next.reports()).toHaveLength(1);
  expect(Buffer.concat(received).includes(stroke.id)).toBe(true);
  expect(Buffer.concat(received).includes(stroke.ink.d)).toBe(false);
  await next[Symbol.asyncDispose]();
  using db = new DatabaseSync(file, { readOnly: true });
  const raw = db.prepare("SELECT entry FROM entry WHERE position=1 AND log=''").get()?.["entry"];

  expect(Buffer.from(parse(instance(Uint8Array), raw)).includes(stroke.ink.d)).toBe(true);
});

test("a rotation can reach a second tab after its first denial, but removal ends both tabs", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  await using room = await rehearsal(join(dir.path, "room.db"), html, assets);
  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  profile.setDefaultTimeout(8000);
  const first = await profile.newPage();
  const second = await profile.newPage();
  const writer = (await joinRoom(first, room.url)) ?? expect.fail();
  expect(await joinRoom(second, room.url)).toBe(writer);
  await first.getByText("Connected", { exact: true }).waitFor();
  await second.getByText("Connected", { exact: true }).waitFor();
  await second.route(
    "**/profile/status",
    async (route) => {
      await route.fulfill({ status: 403, headers: { "X-Canvas-Profile": "denied" } });
    },
    { times: 1 },
  );
  const stale = second.waitForResponse("**/profile/status");
  expect(
    await first.evaluate(
      async () =>
        (
          await fetch("/profile/rotate", {
            method: "POST",
            headers: { "X-Canvas-Profile": "rotate" },
          })
        ).status,
    ),
  ).toBe(204);
  expect((await stale).status()).toBe(403);
  await second.getByText("Connected", { exact: true }).waitFor();
  await first.getByText("Connected", { exact: true }).waitFor();
  let x = 110;
  await expect
    .poll(
      async () => {
        x = x === 110 ? 111 : 110;
        await first.mouse.move(x, 230);

        return second.locator(`[data-peer="${writer}"]`).count();
      },
      { timeout: 8000 },
    )
    .toBe(1);
  const marks = await draw(first, second, 1);
  expect(marks[0]?.writer).toBe(writer);
  await second.locator("#menu").click();
  await second.getByRole("button", { name: "Replay", exact: true }).click();
  await second.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await room.remove(writer)).toMatchObject({ tag: "stored" });

  for (const page of [first, second]) {
    await page.getByText("Access denied", { exact: true }).waitFor();
    expect(await picture(page)).toEqual([]);
    expect(await page.getByRole("button", { name: "Return to live" }).count()).toBe(0);
  }
});

test("a seated visitor reloads and a waiting visitor joins when a seat opens", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  await using room = await rehearsal(join(dir.path, "room.db"), html, assets);
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const waiting = await browser.newPage();

  for (const page of [ann, ben, waiting]) {
    page.setDefaultTimeout(8000);
  }

  const author = await joinRoom(ann, room.url);
  await joinRoom(ben, room.url);
  const marks = await draw(ann, ben, 1);
  expect((await waiting.request.get(room.url)).status()).toBe(200);

  const seats = await ben.evaluateHandle(async () =>
    Promise.all(
      Array.from(
        { length: 14 },
        () =>
          new Promise<WebSocket>((resolve, reject) => {
            const socket = new WebSocket("/sanguine/canvas/drawing");
            socket.onopen = () => resolve(socket);
            socket.onerror = () => reject(new Error("Seat unavailable"));
          }),
      ),
    ),
  );

  expect((await browser.newPage().then((page) => page.goto(room.url)))?.status()).toBe(503);
  expect(await joinRoom(ann, room.url)).toBe(author);
  await expect.poll(() => picture(ann)).toEqual(marks);
  expect((await waiting.goto(room.url))?.status()).toBe(200);
  await waiting.getByText("Room full. Retrying…", { exact: true }).waitFor();
  expect(await picture(waiting)).toEqual([]);
  await seats.evaluate((sockets) => sockets[0]?.close());
  await waiting.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(waiting)).toEqual(marks);
  await seats.evaluate((sockets) => sockets.forEach((socket) => socket.close()));
});

test("reporting selected ink records one durable reference without hiding the drawing", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  const file = join(dir.path, "room.db");
  await using browser = await chromium.launch();
  await using server = await rehearsal(file, html, assets);
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  ben.setDefaultTimeout(4000);
  const author = await joinRoom(ann, server.url);
  const reporter = await joinRoom(ben, server.url);
  const marks = await draw(ann, ben, 1);
  await ben.locator('[data-tool="select"]').click();
  await ben.mouse.click(157, 247);
  await ben.locator('#paper [aria-pressed="true"]').waitFor({ state: "attached" });
  await ben.locator("#menu").click();
  const report = ben.getByRole("button", { name: "Report selected stroke" });
  await report.click();
  await ben.getByText("Stroke reported.", { exact: true }).waitFor();
  await report.click();
  await ben.getByText("Stroke reported.", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(marks);
  expect(await picture(ben)).toEqual(marks);
  const stroke = marks[0]?.id ?? expect.fail();
  const history = String(server.reports()[0]?.["history"]);
  await ben.getByRole("button", { name: "Replay", exact: true }).click();
  await ben.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual(marks);
  expect(await server.hideFromReplay("another-history", stroke)).toBe(false);
  expect(await server.hideFromReplay(history, stroke)).toBe(true);
  await ben.getByText("Replay unavailable", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual([]);
  await ben.getByRole("button", { name: "Return to live" }).click();
  await expect.poll(() => picture(ben)).toEqual(marks);
  await ann.getByText("Saved", { exact: true }).waitFor();
  const both = await draw(ann, ben, 2);
  await server[Symbol.asyncDispose]();
  await using next = await rehearsal(file, html, assets, server.port);
  expect(next.reports()).toEqual([
    {
      author,
      reporter,
      reportedAt: expect.any(Number),
      position: 1,
      stroke: marks[0]?.id,
      history: expect.any(String),
    },
  ]);
  await joinRoom(ben, next.url);
  await ben.locator("#menu").click();
  await ben.getByRole("button", { name: "Replay", exact: true }).click();
  await ben.getByText("Replay · 2", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual(both.filter((mark) => mark.id !== stroke));
  await ben.getByRole("slider", { name: "Replay position" }).press("ArrowLeft");
  await ben.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual([]);
  expect((await fetch(new URL("/reports", next.url))).status).toBe(404);
  await joinRoom(ann, next.url);
  await ann.locator('[data-tool="select"]').click();
  const target = ann.locator(`[data-mark="${stroke}"]`);
  await target.press("Enter");
  await target.press("Delete");
  await expect.poll(() => picture(ann)).toEqual(both.filter((mark) => mark.id !== stroke));
  await ann.getByText("Saved", { exact: true }).waitFor();
  const answer = ann.waitForResponse((response) => response.url().includes("/undo/"));
  await ann.locator("#undo").click();
  expect((await answer).status()).toBe(410);
  await ann.getByText("Stroke removed from replay. Undo skipped.", { exact: true }).waitFor();
  await ann.reload();
  await ann.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both.filter((mark) => mark.id !== stroke));
});

test("missing archived ink keeps the room paused until the operator verifies recovery", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  const file = join(dir.path, "room.db");
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  ann.setDefaultTimeout(8000);
  ben.setDefaultTimeout(8000);
  await using first = await rehearsal(file, html, assets);
  const author = await joinRoom(ann, first.url);
  await joinRoom(ben, first.url);
  const marks = await draw(ann, ben, 1);
  await first.readOnly(true);
  await ann.getByText("View only", { exact: true }).waitFor();
  await expect(archiveStopped(file)).rejects.toThrow("locked");
  await first[Symbol.asyncDispose]();
  expect(await archiveStopped(file)).toBe(1);
  await using ready = await rehearsal(file, html, assets, first.port);

  const resuming = expect(ready.readOnly(false)).rejects.toThrow(
    "Pause changed while checking history",
  );

  await ready.readOnly(true);
  await resuming;
  await ready.readOnly(false);
  expect(await joinRoom(ann, ready.url)).toBe(author);
  await joinRoom(ben, ready.url);
  const both = await draw(ben, ann, 2);
  await ready[Symbol.asyncDispose]();
  await expect(archiveStopped(file)).rejects.toThrow("Pause the drawing");
  await rename(`${file}.archive`, `${file}.unavailable`);
  await using broken = await rehearsal(file, html, assets, first.port);
  expect(await joinRoom(ann, broken.url)).toBe(author);
  await ann.getByText("View only", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both);
  await expect(broken.readOnly(false)).rejects.toThrow("ENOENT");
  await rename(`${file}.unavailable`, `${file}.archive`);
  await broken.readOnly(false);
  await ann.getByText("Saved", { exact: true }).waitFor();
  await rename(`${file}.archive`, `${file}.unavailable`);
  await expect(broken.readOnly(false)).rejects.toThrow("ENOENT");
  await ann.getByText("View only", { exact: true }).waitFor();
  await rename(`${file}.unavailable`, `${file}.archive`);
  await broken.readOnly(false);
  await ann.getByText("Saved", { exact: true }).waitFor();
  await ann.locator("#menu").click();
  await ann.getByRole("button", { name: "Replay", exact: true }).click();
  await ann.getByText("Replay · 2", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both);
  await ann.getByRole("slider", { name: "Replay position" }).press("ArrowLeft");
  await ann.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(marks);
  await rename(`${file}.archive`, `${file}.unavailable`);
  await ann.getByRole("slider", { name: "Replay position" }).press("ArrowRight");
  await ann.getByText("Replay unavailable", { exact: true }).waitFor();
  await ann.getByRole("button", { name: "Return to live" }).click();
  await ann.getByText("View only", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both);
  await expect(broken.readOnly(false)).rejects.toThrow("ENOENT");
  await broken[Symbol.asyncDispose]();
  {
    using progress = new DatabaseSync(`${file}.profiles.sqlite`);
    progress.exec(`CREATE TRIGGER interrupt BEFORE UPDATE OF through ON archive_progress
      WHEN NEW.through > 0 BEGIN SELECT RAISE(ABORT, 'Interrupted rebuild'); END`);
    await expect(archiveStopped(file, { rebuild: true })).rejects.toThrow("Interrupted rebuild");
    progress.exec("DROP TRIGGER interrupt");
  }

  await using interrupted = await rehearsal(file, html, assets, first.port);
  expect(await joinRoom(ann, interrupted.url)).toBe(author);
  await ann.getByText("View only", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both);
  await expect(interrupted.readOnly(false)).rejects.toThrow("Archive copy incomplete");
  await interrupted[Symbol.asyncDispose]();
  expect(await archiveStopped(file)).toBe(2);
  await rename(`${file}.archive`, `${file}.recovered`);
  expect(await archiveStopped(file, { rebuild: true })).toBe(2);
  await expect(archiveStopped(file, { rebuild: true })).rejects.toThrow("EEXIST");
  await using rebuilt = await rehearsal(file, html, assets, first.port);
  await rebuilt.readOnly(false);
  expect(await joinRoom(ann, rebuilt.url)).toBe(author);
  expect(await picture(ann)).toEqual(both);
  await ann.locator("#menu").click();
  await ann.getByRole("button", { name: "Replay", exact: true }).click();
  await ann.getByText("Replay · 2", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(both);
});

test("the operator can pause all edits across restart and restore access", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  const file = join(dir.path, "room.db");
  await using browser = await chromium.launch();
  const left = await browser.newPage();
  const right = await browser.newPage();
  left.setDefaultTimeout(8000);
  right.setDefaultTimeout(8000);
  await using server = await rehearsal(file, html, assets);
  const author = await joinRoom(left, server.url);
  await joinRoom(right, server.url);
  const marks = await draw(left, right, 1);
  await server.readOnly(true);

  for (const page of [left, right]) {
    await page.getByText("View only", { exact: true }).waitFor();
    expect(await page.locator("#studio").evaluate((node) => node.hasAttribute("inert"))).toBe(true);
    expect(await page.locator("#undo").isDisabled()).toBe(true);
    expect(await picture(page)).toEqual(marks);
    expect(
      await page.evaluate(
        async () =>
          (await fetch("/artists", { method: "POST", headers: { "X-Artist": "Pip" } })).status,
      ),
    ).toBe(403);
  }

  await server[Symbol.asyncDispose]();
  await using next = await rehearsal(file, html, assets, server.port);
  expect(await joinRoom(left, next.url)).toBe(author);
  await left.getByText("View only", { exact: true }).waitFor();
  await right.reload();
  await right.getByText("View only", { exact: true }).waitFor();
  await right.locator("#menu").click();
  await right.getByRole("button", { name: "Select a stroke to report" }).click();
  await right.mouse.move(157, 247);
  await right.mouse.down();
  await right.mouse.move(257, 347);
  await right.mouse.up();
  const selection = right.locator('#paper [aria-pressed="true"]');
  await selection.press("Delete");
  await selection.press("ArrowUp");
  expect(await picture(right)).toEqual(marks);
  await right.locator("#menu").click();
  await right.getByRole("button", { name: "Report selected stroke" }).click();
  await right.getByText("Stroke reported.", { exact: true }).waitFor();
  expect(next.reports()).toMatchObject([{ author, position: 1, stroke: marks[0]?.id }]);
  await right.keyboard.press("Escape");
  await next.readOnly(false);

  for (const page of [left, right]) {
    await page.getByText("Saved", { exact: true }).waitFor();
  }

  await draw(right, left, 2);
});

test("personal undo leaves a peer's stroke and skips ink the peer erased", async () => {
  await using dir = await siteFolder();
  const { html, assets } = await site(join(dir.path, "site"));
  await using server = await rehearsal(join(dir.path, "room.db"), html, assets);
  await using browser = await chromium.launch();
  const viewport = { width: 390, height: 844 };
  const ann = await browser.newPage({ viewport });
  const ben = await browser.newPage({ viewport });

  for (const page of [ann, ben]) {
    page.setDefaultTimeout(5000);
    await joinRoom(page, server.url);
  }

  const [first] = await draw(ann, ben, 1);
  expect(await ben.locator("#undo").isDisabled()).toBe(true);
  expect(await ann.evaluate(async () => (await fetch("/undo/1", { method: "POST" })).status)).toBe(
    403,
  );
  await ann.route("**/undo/1", (route) => route.fulfill({ status: 429 }), { times: 1 });
  await ann.locator("#undo").click();
  await ann.getByText("Undo busy. Try again.", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual([first]);
  await ben.mouse.move(120, 290);
  await ben.mouse.down();
  await ben.mouse.move(190, 305);
  await ben.mouse.up();
  await expect.poll(async () => (await picture(ann)).length).toBe(2);
  const second = (await picture(ann)).find((mark) => mark.id !== first?.id) ?? expect.fail();
  await ann.locator("#undo").click();
  await expect.poll(() => picture(ben)).toEqual([second]);
  await expect.poll(() => picture(ann)).toEqual([second]);
  await ann.locator('[data-tool="eraser"]').click();
  await ann.mouse.click(155, 298);
  await expect.poll(() => picture(ben)).toEqual([]);
  await ben.keyboard.press("Control+z");
  await ben.getByText("Stroke changed. Undo skipped.", { exact: true }).waitFor();
  expect(await picture(ben)).toEqual([]);
  await ann.locator("#undo").click();
  await expect.poll(async () => (await picture(ben))[0]?.ink).toEqual(second.ink);
  expect((await picture(ben))[0]?.writer).toBe(first?.writer);
  await ann.locator('[data-tool="select"]').click();
  const restored = ann.locator(`[data-mark="${second.id}"]`);
  await restored.press("Enter");

  for (const offset of [10, 20]) {
    await restored.press("Shift+ArrowRight");
    await expect.poll(async () => (await picture(ben))[0]?.ink.x).toBe(second.ink.x + offset);
    await ann.getByText("Saved", { exact: true }).waitFor();
  }

  for (const offset of [10, 0]) {
    await ann.locator("#undo").click();
    await expect.poll(async () => (await picture(ben))[0]?.ink.x).toBe(second.ink.x + offset);
  }

  await ben.reload();
  await expect.poll(async () => (await picture(ben)).map((item) => item.id)).toEqual([second.id]);
});

async function draw(writer: Page, reader: Page, count: number) {
  await writer.mouse.move(115, 233);
  await writer.mouse.down();
  await writer.mouse.move(199, 260, { steps: 10 });
  await reader.locator("[data-peer] polyline").waitFor();
  expect(await picture(reader)).toHaveLength(count - 1);
  await writer.mouse.up();
  await writer
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  await expect.poll(async () => (await picture(reader)).length).toBe(count);
  const marks = await picture(writer);
  expect(await picture(reader)).toEqual(marks);

  return marks;
}

test("two profiles see unfinished ink and keep both strokes and identities through restarts", async () => {
  await using cleanup = new AsyncDisposableStack();
  const dir = cleanup.use(await siteFolder()).path;
  const { html, assets } = await site(join(dir, "site"));
  const file = join(dir, "room.db");
  let server = await rehearsal(file, html, assets);
  cleanup.defer(() => server[Symbol.asyncDispose]());
  const errors: Array<string> = [];

  async function open(width: number) {
    const context = await chromium.launchPersistentContext(join(dir, String(width)), {
      viewport: { width, height: 844 },
    });

    cleanup.defer(() => context.close());
    context.on("weberror", (event) => errors.push(event.error().message));

    return context.newPage();
  }

  const left = await open(390);
  const right = await open(1280);
  const a = await joinRoom(left, server.url);
  const b = await joinRoom(right, server.url);
  expect(a).not.toBe(b);
  const referral = new URL("/referral", server.url);
  referral.hostname = "127.0.0.1";
  await left.route(referral.href, (route) =>
    route.fulfill({ contentType: "text/html", body: `<a href="${server.url}">Drawing</a>` }),
  );
  await left.goto(referral.href);
  await left.getByRole("link", { name: "Drawing" }).click();
  const returned = left.locator('#save[data-writer^="Visitor-"]');
  await returned.waitFor();
  expect(await returned.getAttribute("data-writer")).toBe(a);
  const [first] = await draw(left, right, 1);
  expect(first?.writer).toBe(a);
  const both = await draw(right, left, 2);
  expect(both).toContainEqual(first);
  expect(both.find((mark) => mark.id !== first?.id)?.writer).toBe(b);
  await left.context().close();
  await right.goto("about:blank");
  const port = server.port;
  await server[Symbol.asyncDispose]();
  server = await rehearsal(file, html, assets, port);
  const reopened = await open(390);
  expect(await joinRoom(reopened, server.url)).toBe(a);
  expect(await joinRoom(right, server.url)).toBe(b);

  for (const page of [reopened, right]) {
    await page
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor();
    expect(await picture(page)).toEqual(both);
  }

  expect(errors).toEqual([]);
});
