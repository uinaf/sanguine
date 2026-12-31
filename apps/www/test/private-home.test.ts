import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "playwright";
import { beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

let folder: string;

beforeAll(async () => {
  const cwd = join(import.meta.dirname, "..");
  folder = await mkdtemp(join(cwd, ".private-"));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "" },
  });

  return () => rm(folder, { recursive: true, force: true });
});

async function visit() {
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  const context = await browser.newContext({
    viewport: { width: 1280, height: 844 },
    serviceWorkers: "block",
  });

  await context.route("https://sanguine.build/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    await route.fulfill({ path: join(folder, pathname === "/" ? "index.html" : pathname) });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  const saved = () => page.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();

  const ready = () => page.locator("#controls:not([inert]) #tools").waitFor();

  const places = () =>
    page
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

  async function drag(from: [number, number], to: [number, number]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  }

  await page.goto("https://sanguine.build/");
  await ready();
  await page.locator('[data-tool="pen"]').click();
  await drag([400, 300], [500, 300]);
  await drag([400, 360], [500, 360]);
  await saved();

  return { page, saved, ready, places, drag };
}

async function holdWrites(page: Page) {
  const release = await page.evaluateHandle(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("sanguine-personal");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const store = db.transaction("drawing", "readwrite").objectStore("drawing");
    let isHeld = true;

    await new Promise<void>((resolve) => {
      const spin = () => {
        resolve();

        if (isHeld) {
          store.get("home").onsuccess = spin;
        } else {
          db.close();
        }
      };

      store.get("home").onsuccess = spin;
    });

    return () => {
      isHeld = false;
    };
  });

  return () => release.evaluate((open) => open());
}

const abortNextWrite = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      this.transaction.abort();

      return request;
    };
  });

test("the built private homepage moves selected strokes together, and one undo takes that back", async () => {
  const { page, saved, ready, places, drag } = await visit();
  const before = await places();

  expect(before).toEqual(["translate(0 0)", "translate(0 0)"]);
  await page.locator('[data-tool="select"]').click();
  await drag([370, 270], [530, 390]);
  expect(await page.locator('[data-mark][aria-pressed="true"]').count()).toBe(2);
  await drag([450, 300], [490, 320]);

  const moved = await places();

  expect(moved[0]).not.toBe(before[0]);
  expect(moved[1]).toBe(moved[0]);
  await saved();
  await page.reload();
  await ready();
  expect(await places()).toEqual(moved);

  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(before);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(moved);

  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");
  await page.locator("[data-mark]").last().press("Shift+Enter");

  for (let i = 0; i < 20; i++) {
    await page.keyboard.down("ArrowRight");
  }

  const nudged = await places();

  expect(nudged).not.toEqual(moved);
  expect(nudged[1]).toBe(nudged[0]);
  await page.keyboard.up("ArrowRight");
  await saved();
  expect(await places()).toEqual(nudged);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(moved);
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  expect(await places()).toEqual(nudged);

  const marked = '[data-mark][aria-pressed="true"]';
  await page.locator("[data-mark]").first().focus();
  await page.keyboard.press("Control+d");
  await saved();
  const copied = await places();
  expect(copied).toHaveLength(4);
  expect(copied.slice(0, 2)).toEqual(nudged);
  expect(copied[2]).not.toBe(nudged[0]);
  expect(await page.locator(marked).count()).toBe(2);
  expect(await page.locator(`${marked}:focus`).count()).toBe(1);
  await page.keyboard.press("ArrowDown");
  await saved();
  expect((await places()).slice(0, 2)).toEqual(nudged);
  expect((await places())[2]).not.toBe(copied[2]);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(copied);
  await saved();
  await page.locator("#undo").click();
  await page.locator("[data-mark]").nth(2).waitFor({ state: "detached" });
  expect(await places()).toEqual(nudged);
  expect(await page.locator("#origin path").count()).toBe(60);
});

test("a keyboard undo waits for a held move and survives retry if the move fails", async () => {
  const { page, saved, places } = await visit();

  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");
  await page.locator("[data-mark]").last().press("Shift+Enter");
  await page.keyboard.press("ArrowDown");
  await saved();

  const before = await places();
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-mark"));
  const focus = await focused();

  expect(before).toEqual(["translate(0 1)", "translate(0 1)"]);
  expect(focus).toBeTruthy();

  async function moveAndUndo(isHeld: boolean) {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down("ArrowRight");
    }

    if (!isHeld) {
      await page.keyboard.up("ArrowRight");
    }

    await page.keyboard.down("Control");
    await page.keyboard.down("z");
    await page.keyboard.down("z");
    await page.keyboard.up("z");
    await page.keyboard.up("Control");
    await page.keyboard.up("ArrowRight");
    expect(await page.locator("#save").textContent()).toBe("Saving…");
    expect(await page.locator("#undo").isDisabled()).toBe(true);
  }

  const moved = ["translate(3 1)", "translate(3 1)"];

  for (const isHeld of [true, false]) {
    const release = await holdWrites(page);
    await moveAndUndo(isHeld);
    await release();
    await saved();
    expect(await places(), isHeld ? "while held" : "after release").toEqual(before);
    expect(await focused()).toBe(focus);
    await page.keyboard.press("Control+Shift+z");
    await page.locator("#redo:disabled").waitFor({ state: "attached" });
    await saved();
    expect(await places()).toEqual(moved);
    await page.keyboard.press("Control+z");
    await page.locator("#redo:enabled").waitFor();
    expect(await places()).toEqual(before);
  }

  await abortNextWrite(page);
  const release = await holdWrites(page);
  await moveAndUndo(true);
  await release();
  await page.locator("#retry:enabled").waitFor();
  expect(await page.locator("#save").textContent()).toBe("Not saved");
  expect(await places()).toEqual(before);
  await page.keyboard.press("Control+z");
  expect(await places()).toEqual(before);
  await page.locator("#retry").click();
  await saved();
  expect(await places()).toEqual(before);
  await page.locator("#redo").click();
  await saved();
  expect(await places()).toEqual(moved);
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await places()).toEqual(before);
});

const rows = (page: Page) =>
  page.locator("[data-mark] [data-ink]").evaluateAll((paths) =>
    paths.map((path) => {
      const { top, bottom } = path.getBoundingClientRect();

      return Math.round((top + bottom) / 2);
    }),
  );

const isBlocked = (page: Page) =>
  page.locator("#studio").evaluate((studio: HTMLElement) => studio.inert);

async function failWhileDrawing() {
  const visited = await visit();
  const { page, drag } = visited;
  const release = await holdWrites(page);
  await abortNextWrite(page);
  await drag([400, 480], [500, 480]);
  await page.mouse.move(400, 420);
  await page.mouse.down();
  await page.mouse.move(450, 420);
  await release();
  await page.locator("#retry:enabled").waitFor();
  expect(await rows(page)).toEqual([300, 360]);

  const lift = async () => {
    await page.mouse.move(500, 420);
    await page.mouse.up();
  };

  const reopened = async () => {
    const tab = await page.context().newPage();
    await tab.goto("https://sanguine.build/");
    await tab.locator("#controls:not([inert]) #tools").waitFor();
    const found = await rows(tab);
    await tab.close();

    return found;
  };

  return { ...visited, lift, reopened };
}

test("a stroke under way when a save fails is kept behind the failed one, and Retry saves both once", async () => {
  const { page, saved, drag, lift, reopened } = await failWhileDrawing();

  await page.keyboard.press("Control+z");
  expect(await page.locator("#undo").isDisabled()).toBe(true);
  await lift();
  expect(await isBlocked(page)).toBe(true);
  await drag([400, 540], [500, 540]);
  await page.locator("#retry:enabled").waitFor();
  expect(await page.locator("#save").textContent()).toBe("Not saved");
  expect(await rows(page)).toEqual([300, 360]);
  expect(await reopened()).toEqual([300, 360]);

  await page.locator("#retry").click();
  await saved();
  expect(await rows(page)).toEqual([300, 360, 480, 420]);
  expect(await isBlocked(page)).toBe(false);
  expect(await reopened()).toEqual([300, 360, 480, 420]);

  for (const left of [
    [300, 360, 480],
    [300, 360],
  ]) {
    await page.locator("#undo").click();
    await page.locator("#undo:enabled").waitFor();
    expect(await rows(page)).toEqual(left);
  }

  await page.locator("#redo").click();
  await page.locator("#redo:enabled").waitFor();
  await page.locator("#redo").click();
  await page.locator("#redo:disabled").waitFor({ state: "attached" });
  await saved();
  expect(await rows(page)).toEqual([300, 360, 480, 420]);
});

test("a stroke that the keyboard draws survives a failed save", async () => {
  const { page, saved, drag } = await visit();
  const release = await holdWrites(page);
  await abortNextWrite(page);
  await drag([400, 480], [500, 480]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+ArrowRight");
  await release();
  await page.locator("#retry:enabled").waitFor();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Enter");
  expect(await isBlocked(page)).toBe(true);
  expect(await rows(page)).toEqual([300, 360]);
  await page.locator("#retry").click();
  await saved();

  const all = await rows(page);

  expect(all).toHaveLength(4);
  expect(all.slice(0, 3)).toEqual([300, 360, 480]);
});

test("a stroke under way survives a failed save while the window is in the background", async () => {
  const { page, saved, drag } = await visit();
  const release = await holdWrites(page);
  await abortNextWrite(page);
  await drag([400, 480], [500, 480]);
  await page.mouse.move(400, 420);
  await page.mouse.down();
  await page.mouse.move(450, 420);
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new FocusEvent("blur"));
  });
  await release();
  await page.locator("#retry:enabled").waitFor();
  expect(await isBlocked(page)).toBe(false);
  await page.mouse.move(500, 420);
  await page.mouse.up();
  expect(await isBlocked(page)).toBe(true);
  await page.locator("#retry").click();
  await saved();
  expect(await rows(page)).toEqual([300, 360, 480, 420]);
});

const cancelNextMove = (page: Page) =>
  page.locator("#paper").evaluate((paper: SVGSVGElement) => {
    const cancel = ({ pointerId }: PointerEvent) => {
      paper.dispatchEvent(new PointerEvent("pointercancel", { pointerId, bubbles: true }));
    };

    paper.addEventListener("pointermove", cancel, { once: true });
  });

test("cancelling a stroke in the background blocks new ink until the failed save is resolved", async () => {
  const { page, drag, saved } = await visit();
  const release = await holdWrites(page);
  await abortNextWrite(page);
  await drag([400, 480], [500, 480]);
  await page.mouse.move(400, 420);
  await page.mouse.down();
  await page.mouse.move(450, 420);
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new FocusEvent("blur"));
  });
  await release();
  await page.locator("#retry:enabled").waitFor();
  expect(await isBlocked(page)).toBe(false);
  await page.keyboard.press("Escape");
  expect(await isBlocked(page), "the cancelled stroke is over").toBe(true);
  await page.mouse.up();
  await drag([400, 540], [500, 540]);
  await page.locator("#retry").click();
  await saved();
  expect(await rows(page)).toEqual([300, 360, 480]);
});

test.for(["Escape", "pointercancel"])(
  "a stroke that %s ends after a failed save is never saved",
  async (end) => {
    const { page, saved, lift, reopened } = await failWhileDrawing();

    if (end === "Escape") {
      await page.keyboard.press("Escape");
    } else {
      await cancelNextMove(page);
      await page.mouse.move(460, 420);
    }

    expect(await isBlocked(page)).toBe(true);
    await lift();
    await page.locator("#retry").click();
    await saved();
    expect(await rows(page)).toEqual([300, 360, 480]);
    expect(await reopened()).toEqual([300, 360, 480]);
  },
);

test("Discard drops a held stroke, but not one that is finished after it", async () => {
  const first = await failWhileDrawing();
  await first.lift();
  await first.page.locator("#discard:enabled").click();
  expect(await isBlocked(first.page)).toBe(false);
  await first.drag([400, 540], [500, 540]);
  await first.saved();
  expect(await rows(first.page)).toEqual([300, 360, 540]);
  expect(await first.reopened()).toEqual([300, 360, 540]);

  const second = await failWhileDrawing();
  await second.page.locator("#discard").press("Enter");
  await second.lift();
  await second.saved();
  expect(await rows(second.page)).toEqual([300, 360, 420]);
  expect(await second.reopened()).toEqual([300, 360, 420]);
});

test.for(["saves", "fails again"])(
  "a stroke finished during a Retry that %s stays behind the failed one",
  async (outcome) => {
    const { page, saved, lift, reopened } = await failWhileDrawing();
    const release = await holdWrites(page);

    if (outcome === "fails again") {
      await abortNextWrite(page);
    }

    await page.locator("#retry").press("Enter");
    await page.locator("#retry:disabled").waitFor();
    await lift();
    await release();

    if (outcome === "fails again") {
      await page.locator("#retry:enabled").waitFor();
      expect(await rows(page)).toEqual([300, 360]);
      expect(await isBlocked(page)).toBe(true);
      await page.locator("#retry").click();
    }

    await saved();
    expect(await rows(page)).toEqual([300, 360, 480, 420]);
    expect(await reopened()).toEqual([300, 360, 480, 420]);
  },
);

test("finishing a stroke keeps the latest error from Try again on screen", async () => {
  const { page, lift, saved, reopened } = await failWhileDrawing();
  const error = page.locator("#loading");
  expect(await error.textContent()).toBe("Drawing transaction aborted");

  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => {
      IDBObjectStore.prototype.put = put;
      throw new Error("No space left");
    };
  });

  await page.locator("#retry").press("Enter");
  await page.locator("#retry:enabled").waitFor();
  expect(await error.textContent()).toBe("No space left");
  await lift();
  await page.locator("#retry:enabled").waitFor();
  expect(await error.textContent(), "after the stroke ends").toBe("No space left");
  expect(await rows(page)).toEqual([300, 360]);
  await page.locator("#retry").click();
  await saved();
  expect(await reopened()).toEqual([300, 360, 480, 420]);
});

test("a stroke under way when an undo conflicts with another tab is saved at once", async () => {
  const { page, saved, ready } = await visit();
  const other = await page.context().newPage();
  await other.goto("https://sanguine.build/");
  await other.locator("#controls:not([inert]) #tools").waitFor();
  await other.locator('[data-tool="pen"]').click();
  const release = await holdWrites(page);
  await other.mouse.move(400, 480);
  await other.mouse.down();
  await other.mouse.move(500, 480);
  await other.mouse.up();
  expect(await other.locator("#save").textContent()).toBe("Saving…");
  await page.locator("#paper").focus();
  await page.keyboard.press("Control+z");
  await page.mouse.move(400, 420);
  await page.mouse.down();
  await page.mouse.move(450, 420);
  await release();

  const back = page.getByRole("button", { name: "Return to drawing" });
  await back.waitFor();
  expect(await page.locator("#loading").textContent()).toContain("another tab");
  await page.mouse.move(500, 420);
  await page.mouse.up();
  expect(await isBlocked(page)).toBe(true);
  await page.locator("#discard:enabled").waitFor();
  expect(await rows(page)).toEqual([300, 360, 480, 420]);
  await back.click();
  await saved();
  await page.locator("#undo").click();
  await page.locator("#redo:enabled").waitFor();
  expect(await rows(page)).toEqual([300, 360, 480]);
  await page.locator("#redo").click();
  await saved();
  await page.reload();
  await ready();
  expect(await rows(page)).toEqual([300, 360, 480, 420]);
});

async function holdArrow(marks: "one" | "both") {
  const visited = await visit();
  const { page, places } = visited;
  await page.locator('[data-tool="select"]').click();
  await page.locator("[data-mark]").first().press("Enter");

  if (marks === "both") {
    await page.locator("[data-mark]").last().press("Shift+Enter");
  }

  const at = (place: string) => [place, marks === "both" ? place : "translate(0 0)"];
  const lock = () => holdWrites(page);

  const hold = async () => {
    await page.keyboard.press("ArrowDown");

    for (let i = 0; i < 5; i++) {
      await page.keyboard.down("ArrowRight");
    }

    expect(await places()).toEqual(at("translate(5 1)"));
  };

  return { ...visited, at, lock, hold };
}

test.for(["one", "both"] as const)(
  "an arrow held on %s of two strokes when a save fails is saved only by Retry",
  async (marks) => {
    const { page, saved, ready, places, at, lock, hold } = await holdArrow(marks);
    const release = await lock();
    await abortNextWrite(page);
    await hold();
    await release();
    await page.locator("#retry:enabled").waitFor();
    await page.keyboard.up("ArrowRight");
    expect(await places()).toEqual(at("translate(0 0)"));
    expect(await page.locator("#save").textContent()).toBe("Not saved");

    const other = await page.context().newPage();
    await other.goto("https://sanguine.build/");
    await other.locator("#controls:not([inert]) #tools").waitFor();

    const stored = await other
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

    expect(stored).toEqual(at("translate(0 0)"));
    await other.close();

    await page.locator("#retry").click();
    await saved();
    expect(await places()).toEqual(at("translate(5 1)"));

    for (const place of ["translate(0 1)", "translate(0 0)"]) {
      await page.locator("#undo").click();
      await saved();
      expect(await places()).toEqual(at(place));
    }

    await page.locator("#redo").click();
    await saved();
    await page.locator("#redo").click();
    await saved();
    await page.reload();
    await ready();
    expect(await places()).toEqual(at("translate(5 1)"));
  },
);

test.for(["Discard", "Escape"])("%s gives up an arrow move around a failed save", async (way) => {
  const { page, saved, ready, places, at, lock, hold } = await holdArrow("both");
  const release = await lock();
  await abortNextWrite(page);
  await hold();

  if (way === "Escape") {
    await page.keyboard.press("Escape");
  }

  await release();
  await page.locator("#retry:enabled").waitFor();
  await page.keyboard.up("ArrowRight");
  await page.locator(way === "Escape" ? "#retry" : "#discard").click();
  await saved();
  const left = at(way === "Escape" ? "translate(0 1)" : "translate(0 0)");
  expect(await places()).toEqual(left);
  await page.reload();
  await ready();
  expect(await places()).toEqual(left);
});

test.for(["Retry", "Discard", "Escape", "pointercancel"])(
  "%s for a drag of two strokes interrupted by a storage failure",
  async (way) => {
    const { page, saved, ready, places, at, lock } = await holdArrow("both");
    const release = await lock();
    await abortNextWrite(page);
    await page.keyboard.press("ArrowDown");
    await page.mouse.move(450, 301);
    await page.mouse.down();
    await page.mouse.move(495, 301, { steps: 4 });
    const [shown] = await places();
    expect(shown).toMatch(/^translate\([1-9][\d.]* 1\)$/u);
    expect(await places()).toEqual([shown, shown]);

    if (way === "Escape") {
      await page.keyboard.press("Escape");
    } else if (way === "pointercancel") {
      await cancelNextMove(page);
      await page.mouse.move(500, 301);
    }

    await release();
    await page.locator("#retry:enabled").waitFor();
    await page.mouse.up();
    expect(await page.locator("#save").textContent()).toBe("Not saved");
    await page.locator(way === "Discard" ? "#discard" : "#retry").click();
    await saved();

    const expected =
      way === "Retry"
        ? [shown, shown]
        : at(way === "Discard" ? "translate(0 0)" : "translate(0 1)");

    expect(await places(), "the last move before the storage error").toEqual(expected);
    await page.reload();
    await ready();
    expect(await places()).toEqual(expected);

    if (way === "Retry") {
      for (const place of ["translate(0 1)", "translate(0 0)"]) {
        await page.locator("#undo").click();
        await saved();
        expect(await places()).toEqual(at(place));
      }
    }
  },
);

test("Retry keeps a resize that was in progress when saving the copy failed", async () => {
  const { page, drag, ready, saved, places } = await visit();
  await page.locator('[data-tool="box"]').click();
  await drag([650, 310], [800, 430]);
  await saved();
  await page.locator('[data-tool="select"]').click();
  const marks = page.locator("[data-mark]");

  const paths = () =>
    marks.locator("[data-ink]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("d")));

  const originals = await paths();
  expect(originals).toHaveLength(3);
  await marks.last().press("Enter");

  const release = await holdWrites(page);
  await abortNextWrite(page);
  await page.keyboard.press("Control+d");
  expect(await paths()).toEqual([...originals, originals[2]]);
  expect((await places()).at(-1)).toBe("translate(16 16)");

  const corner = await marks
    .last()
    .locator('[data-corner="right bottom"]')
    .evaluate((node: SVGPathElement) => {
      const { x, y } = node.getPointAtLength(0).matrixTransform(node.getScreenCTM()!);

      return { x, y };
    });

  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 50, corner.y + 30);
  const resized = await paths();
  expect(resized.slice(0, 3)).toEqual(originals);
  expect(resized[3]).not.toBe(originals[2]);
  await release();
  await page.locator("#retry:enabled").waitFor();
  await page.mouse.up();
  expect(await paths()).toEqual(originals);
  await page.locator("#retry").click();
  await saved();
  await page.reload();
  await ready();
  expect(await paths(), "the visible resize survives retry and reload").toEqual(resized);
  expect((await places()).at(-1)).toBe("translate(16 16)");
  await page.locator("#undo").click();
  await saved();
  expect(await paths()).toEqual([...originals, originals[2]]);
  await page.locator("#undo").click();
  await saved();
  expect(await paths()).toEqual(originals);
});

async function conflictWhileMoving(command: "move" | "undo") {
  const visited = await visit();
  const { page } = visited;
  const other = await page.context().newPage();
  await other.goto("https://sanguine.build/");
  await other.locator("#controls:not([inert]) #tools").waitFor();
  await page.bringToFront();

  for (const tab of [page, other]) {
    await tab.locator('[data-tool="select"]').click();
    await tab.locator("[data-mark]").first().press("Enter");
  }

  const release = await holdWrites(page);
  await other.keyboard.press("ArrowDown");
  expect(await other.locator("#save").textContent()).toBe("Saving…");
  await page.keyboard.press(command === "move" ? "ArrowUp" : "Control+z");

  return { ...visited, release };
}

test.for(["arrow", "drag"])(
  "a conflict on one stroke keeps a held %s move on the other",
  async (way) => {
    const { page, release, places, saved, ready } = await conflictWhileMoving("move");

    if (way === "arrow") {
      await page.locator("[data-mark]").last().press("Enter");

      for (let i = 0; i < 5; i++) {
        await page.keyboard.down("ArrowRight");
      }
    } else {
      await page.mouse.move(450, 360);
      await page.mouse.down();
      await page.mouse.move(495, 360, { steps: 4 });
    }

    const [, shown] = await places();
    expect(shown).toMatch(/^translate\([1-9][\d.]* 0\)$/u);
    await release();
    await page.locator("#discard:enabled").waitFor();
    expect(await page.locator("#loading").textContent()).toContain("Stroke changed in another tab");

    if (way === "arrow") {
      await page.keyboard.up("ArrowRight");
    } else {
      await page.mouse.up();
    }

    const kept = ["translate(0 1)", shown];
    expect(await places(), "only the other tab's stroke conflicts").toEqual(kept);
    await page.locator("#retry").click();
    await page.locator("#discard:enabled").click();
    await saved();
    await page.reload();
    await ready();
    expect(await places()).toEqual(kept);
    await page.locator("#undo").click();
    await saved();
    expect(await places()).toEqual(["translate(0 1)", "translate(0 0)"]);
  },
);

test("a conflict on both the undo and the held drag offers a choice for the drag", async () => {
  const { page, release, places, saved, ready } = await conflictWhileMoving("undo");
  await page.mouse.move(450, 300);
  await page.mouse.down();
  await page.mouse.move(495, 300, { steps: 4 });
  expect((await places())[0]).toMatch(/^translate\([1-9][\d.]* 0\)$/u);
  await release();
  await page.locator("#discard:enabled").waitFor();
  await page.mouse.up();
  expect(await page.locator("#retry").isVisible(), "the drag needs a decision too").toBe(true);
  expect(await page.locator("#discard").textContent()).toBe("Discard unsaved changes");
  await page.locator("#retry").click();
  await page.locator("#discard:enabled").click();
  await saved();
  await page.reload();
  await ready();
  expect(await places()).toEqual(["translate(0 1)", "translate(0 0)"]);
});

test.for(["conflict", "failure"])(
  "an arrow held over a %s never moves a stroke that another tab moved",
  async (kind) => {
    const { page, saved, ready, places, lock, hold } = await holdArrow("one");
    const other = await page.context().newPage();
    await other.goto("https://sanguine.build/");
    await other.locator("#controls:not([inert]) #tools").waitFor();
    await other.locator('[data-tool="select"]').click();
    await other.locator("[data-mark]").first().press("Enter");
    const release = await lock();

    const moveElsewhere = () => other.keyboard.press("ArrowDown");

    if (kind === "conflict") {
      await moveElsewhere();
      expect(await other.locator("#save").textContent()).toBe("Saving…");
    } else {
      await abortNextWrite(page);
    }

    await hold();
    await release();
    await page.locator("#retry:enabled").waitFor();
    await page.keyboard.up("ArrowRight");

    if (kind === "failure") {
      await moveElsewhere();
      await other.locator("#save").filter({ hasText: "Saved on this device" }).waitFor();
    }

    await page.locator("#retry").click();
    await page.locator("#loading").filter({ hasText: "another tab" }).waitFor();
    await page.locator("#discard:enabled").click();
    await saved();

    const left = ["translate(0 1)", "translate(0 0)"];
    expect(await places()).toEqual(left);
    await page.reload();
    await ready();
    expect(await places()).toEqual(left);
  },
);
