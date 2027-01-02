import type { OpenDrawing } from "@sanguine.build/client/drawing";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { openSharedPage } from "../../apps/www/test/shared-page.ts";

type Left = Pick<
  ReturnType<OpenDrawing["unsaved"]>[number],
  "id" | "code" | "message" | "next" | "canSendAgain" | "isOnDevice" | "isChecking"
>;

declare global {
  interface Window {
    leave: (changes: ReadonlyArray<Left>) => void;
    offline: (away: boolean, next?: ReadonlyArray<Left>) => void;
    finishRetry: () => void;
    acted: Array<string>;
  }
}

const room = `
  let changes = [];
  const state = { why: null, isSaved: false, waiting: 0, keeping: 0, canEdit: true, you: "ann" };
  window.acted = [];
  export async function openDrawing({ onChange }) {
    const end = (how) => async (id) => {
      window.acted.push(how + " " + id);
      if (id === "slow") await new Promise((resolve) => { window.finishRetry = resolve; });
      if (id === "fails") throw new Error("device full");
      changes = changes.filter((change) => change.id !== id);
      onChange();
      if (id === "late") throw new Error("already gone");
    };
    window.leave = (next) => { changes = next; onChange(); };
    window.offline = (away, next = changes) => {
      state.why = away ? "offline" : null;
      changes = next;
      onChange();
    };
    const marks = [], peers = [], drags = new Map();
    return { loaded: Promise.resolve(), state: () => state, marks: () => marks, peers: () => peers, here: () => [],
      drags: () => drags, unsaved: () => changes, sendAgain: end("send"), drop: end("drop"),
      showPresence() {}, showDrag() {}, close() {} };
  }`;

async function openRecovery(hasTouch = false) {
  const page = await openSharedPage(room, hasTouch);
  page.on("dialog", (dialog) => void dialog.accept());

  return page;
}

const leave = (page: Page, ...changes: ReadonlyArray<Left>) =>
  page.evaluate((next) => window.leave(next), changes);

const acted = (page: Page) => page.evaluate(() => window.acted);

const ready = (id: string): Left => ({
  ...{ id, code: "never_sent", canSendAgain: true, isOnDevice: true },
  message: "This was never sent, because its page was closed.",
  next: "Send it now, or drop it. It can undo newer work.",
});

const blocked = (id: string): Left => ({
  ...ready(id),
  next: "Wait until the change that adds it has an answer, or drop this one.",
  canSendAgain: false,
});

test("a change that waits does not hide one that can go out, which then stays on offer", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, blocked("move"), ready("group"));
  expect(await page.locator("#pending").innerText()).toBe("2 unsaved changes");
  expect(await send.isVisible(), "the way out").toBe(true);

  await leave(page, ready("move"), ready("group"));
  await send.click();
  expect(await acted(page), "the offer stays when the other can go too").toEqual(["send group"]);

  await leave(page, blocked("move"));
  expect(await send.isVisible(), "only the waiting one is left").toBe(false);
  await page.locator("#drop").click();
  expect(await acted(page)).toEqual(["send group", "drop move"]);
});

test.each(["send", "drop"])(
  "a press on %s never acts on the change that came under it",
  async (id) => {
    const page = await openRecovery();
    const control = page.locator(`#${id}`);

    await leave(page, ready("first"), ready("second"));
    await control.hover();
    await page.mouse.down();
    await leave(page, ready("second"));
    await page.mouse.up();
    expect(await acted(page), "nothing else").toEqual([]);

    await control.click();
    expect(await acted(page), "a new press works").toEqual([`${id} second`]);
  },
);

test.each(["send", "drop"])(
  "a tap on %s never acts on the change that came under the finger",
  async (id) => {
    const page = await openRecovery(true);
    const control = page.locator(`#${id}`);

    await leave(page, ready("first"), ready("second"));
    await control.evaluate((button, next) => {
      button.addEventListener("touchstart", () => window.leave([next]), { once: true });
    }, ready("second"));
    await control.tap();
    expect(await acted(page), "the old tap ends here").toEqual([]);
    expect(await page.locator("#pending").innerText(), "the list changed").toBe("Unsaved change");

    await control.tap();
    expect(await acted(page), "a fresh tap works").toEqual([`${id} second`]);
  },
);

test("Space acts only on the change that had focus when the key went down", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, ready("first"), ready("second"));
  await send.focus();
  await page.keyboard.down("Space");
  await leave(page, ready("second"));
  await page.keyboard.up("Space");
  expect(await acted(page)).toEqual([]);

  await send.press("Space");
  await leave(page, ready("third"));
  await send.press("Enter");
  expect(await acted(page)).toEqual(["send second", "send third"]);
});

test.each(["send", "drop"])(
  "the next change keeps focus on %s and needs a new key press",
  async (id) => {
    const page = await openRecovery();
    const focused = () => page.evaluate(() => document.activeElement?.id);

    await leave(page, ready("first"), ready("second"), ready("third"));
    await page.locator(`#${id}`).focus();
    await page.keyboard.down("Space");
    await leave(page, ready("second"), ready("third"));
    await page.keyboard.up("Space");
    expect(await acted(page), "the release belongs to the first change").toEqual([]);
    expect(await focused(), "the list changed").toBe(id);

    await page.keyboard.down("Enter");
    expect(await acted(page)).toEqual([`${id} second`]);
    expect(await focused(), "the action finished").toBe(id);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await acted(page), "holding Enter acts once").toEqual([`${id} second`]);

    await page.keyboard.press("Space");
    expect(await acted(page)).toEqual([`${id} second`, `${id} third`]);
  },
);

test("recovery never takes focus from the page or moves it from send to discard", async () => {
  const page = await openRecovery();

  await page.locator("#share").focus();
  await leave(page, ready("first"));
  await leave(page, ready("second"));
  expect(await page.locator("#share:focus").count()).toBe(1);

  await page.locator("#send").focus();
  await leave(page, blocked("move"));
  expect(await page.locator("#drop:focus").count()).toBe(0);
  await page.keyboard.press("Enter");
  expect(await acted(page)).toEqual([]);
});

test("Send keeps keyboard focus through a disconnect unless the person moves on", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, {
    ...ready("first"),
    code: "canvas_full",
    message: "The canvas is full.",
    next: "Remove something from it. Then send this one again.",
  });
  await send.focus();

  for (const move of [false, true]) {
    await page.evaluate(() => window.offline(true));
    expect(await send.isDisabled()).toBe(true);
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => done()));
        }),
    );
    await page.keyboard.press("Enter");
    await page.keyboard.down("Space");
    expect(await acted(page), "offline").toEqual([]);

    if (move) {
      await page.locator("#share").focus();
    }

    await page.evaluate(() => window.offline(false));
    await page.keyboard.up("Space");
    expect(await acted(page), "the key went down while offline").toEqual([]);
    expect(await send.isEnabled()).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id), "connected").toBe(
      move ? "share" : "send",
    );
  }
});

const checking = (id: string): Left => ({
  ...ready(id),
  isChecking: true,
  message: "Checking whether this edit was saved.",
  next: "Wait for the server to check the original edit.",
  canSendAgain: false,
});

test("when the create is refused, Discard offers it before the change that needs it", async () => {
  const page = await openRecovery();
  const drop = page.locator("#drop");

  const create = {
    ...blocked("add"),
    code: "too_large",
    message: "A node would become too large.",
    next: "Save less in this node. Then drop this change.",
  } as const;

  const move = { ...blocked("move"), next: "Drop the change that adds it first." };

  await leave(page, blocked("move"));
  await drop.focus();
  await leave(page, create, move);
  expect(await page.locator("#reason").innerText(), "the change to drop").toContain(create.message);
  await page.keyboard.press("Enter");
  expect(await acted(page)).toEqual(["drop add"]);
});

test.each(["send", "drop"])(
  "when all changes need a lookup, %s stays on the offered change",
  async (id) => {
    const page = await openRecovery();
    const focused = () => page.evaluate(() => document.activeElement?.id);

    await leave(page, blocked("move"), ready("group"));
    await page.locator(`#${id}`).focus();
    await leave(page, ready("move"), ready("group"));
    const waiting = [checking("move"), checking("group")];

    await page.evaluate((next) => window.offline(true, next), waiting);
    expect(await focused(), "offline").toBe(id);
    await page.evaluate(() => window.offline(false));
    expect(await focused(), "checking both changes").toBe(id);
    await leave(page, ready("move"), ready("group"));
    expect(await focused(), "both can go out").toBe(id);
    await page.keyboard.press("Enter");
    expect(await acted(page), "the same change").toEqual([`${id} group`]);
  },
);

test.each(["send", "drop"])(
  "a lookup keeps %s on the offered change when another one can go out",
  async (id) => {
    const page = await openRecovery();
    const focused = () => page.evaluate(() => document.activeElement?.id);

    const other: Left = {
      ...ready("other"),
      code: "canvas_full",
      message: "The canvas is full.",
      next: "Remove something from it. Then send this one again.",
    };

    await leave(page, ready("group"));
    await page.locator(`#${id}`).focus();

    for (const order of [
      [checking("group"), other],
      [other, checking("group")],
    ]) {
      await page.evaluate((next) => window.offline(true, next), order);
      expect(await page.locator("#reason").innerText()).toContain(checking("group").message);
      await page.evaluate(() => window.offline(false));
      expect(await page.locator("#reason").innerText()).toContain(checking("group").message);
      expect(await focused()).toBe(id);
    }

    await leave(page, other, ready("group"));
    await page.keyboard.press("Enter");
    expect(await acted(page), "the same change").toEqual([`${id} group`]);
  },
);

test("leaving the panel during a lookup reveals a change that can go out", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, ready("first"), ready("second"));
  await send.focus();
  await leave(page, checking("first"), ready("second"));
  expect(await send.isDisabled(), "keep the focused change").toBe(true);
  await page.locator("#share").focus();
  expect(await send.isEnabled(), "show the change that can go out").toBe(true);
  expect(await page.locator("#share:focus").count()).toBe(1);
  await send.click();
  expect(await acted(page)).toEqual(["send second"]);
});

test("Send keeps focus when a lookup finds its change saved before the next answer", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, ready("first"), ready("second"));
  await send.focus();
  await leave(page, checking("first"), checking("second"));
  await leave(page, checking("second"));
  expect(await page.locator("#send:focus").count(), "still checking the next one").toBe(1);
  await page.keyboard.press("Enter");
  expect(await acted(page)).toEqual([]);
  await leave(page, ready("second"));
  await page.keyboard.press("Enter");
  expect(await acted(page)).toEqual(["send second"]);
});

test("Send now stays focused while the server checks a closed tab again", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, ready("first"));
  await send.focus();

  for (const move of [false, true]) {
    await page.evaluate((change) => {
      window.offline(true);
      window.leave([change]);
    }, checking("first"));
    expect(await send.isVisible(), "still on the same change").toBe(true);
    expect(await send.isDisabled()).toBe(true);
    await page.evaluate(() => window.offline(false));
    expect(await send.isDisabled(), "connected, still checking").toBe(true);
    expect(await page.locator("#send:focus").count()).toBe(1);
    await page.keyboard.press("Enter");
    await page.keyboard.down("Space");

    if (move) {
      await page.locator("#reason").click();
    }

    await leave(page, ready("first"));
    await page.keyboard.up("Space");
    expect(await acted(page)).toEqual([]);
    expect(await send.isEnabled()).toBe(true);
    expect(await page.locator("#send:focus").count()).toBe(move ? 0 : 1);
  }
});

test("a retry never takes focus back after a click on the background", async () => {
  const page = await openRecovery();
  const send = page.locator("#send");

  await leave(page, ready("slow"), ready("second"));
  await send.press("Enter");
  expect(await send.isDisabled()).toBe(true);
  await page.locator("#reason").click();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await page.evaluate(() => window.finishRetry());
  await page.waitForFunction(
    () => document.querySelector("#pending")?.textContent === "Unsaved change",
  );
  expect(await send.isEnabled()).toBe(true);
  await page.keyboard.press("Space");
  expect(await acted(page), "Space belongs to the page").toEqual(["send slow"]);
});

test("a failure stays with its change even when the next one appears before the answer", async () => {
  const page = await openRecovery();
  const reason = page.locator("#reason");
  const next = ready("next");

  await leave(page, ready("fails"));
  await page.locator("#send").click();
  expect(await reason.innerText()).toContain("Couldn’t finish.");
  await leave(page, ready("fails"));
  expect(await reason.innerText()).toContain("Couldn’t finish.");
  await leave(page, ready("late"), next);
  expect(await reason.innerText()).toBe(`${next.message} ${next.next}`);
  await page.locator("#send").click();
  expect(await acted(page)).toEqual(["send fails", "send late"]);
  expect(await reason.innerText()).toBe(`${next.message} ${next.next}`);
});

test("new advice for the same change replaces a failure and the failure stays gone", async () => {
  const page = await openRecovery();
  const reason = page.locator("#reason");
  const send = page.locator("#send");
  const first = ready("fails");
  const waiting = blocked("fails");

  await leave(page, first);
  await send.click();
  expect(await reason.innerText()).toContain("Couldn’t finish.");
  await leave(page, waiting);
  expect(await reason.innerText(), "now the change has to wait").toBe(
    `${waiting.message} ${waiting.next}`,
  );
  expect(await send.isVisible()).toBe(false);
  await leave(page, first);
  expect(await reason.innerText(), "it can go again").toBe(`${first.message} ${first.next}`);
  expect(await send.isVisible()).toBe(true);
  expect(await acted(page)).toEqual(["send fails"]);
});

test("the person can decline both an uncertain retry and a discard", async () => {
  const page = await openSharedPage(room);
  const questions: Array<string> = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  const change: Left = { ...ready("first"), code: "unknown", message: "It might be saved." };
  await leave(page, change);
  await page.locator("#send").click();
  await page.locator("#drop").click();
  expect(questions).toEqual([
    `${change.message} ${change.next}`,
    "Discard this change from this device?",
  ]);
  expect(await acted(page)).toEqual([]);
});
