import { expect, test } from "vite-plus/test";

import type { Mark } from "../src/editor.ts";
import { before, openEditor } from "./open-editor.ts";

declare const heard: Array<ReadonlyArray<Mark>>;
declare const saved: Array<number>;
declare const refuse: () => void;
declare const preview: (id: string, x: number, y: number) => void;
declare const drags: Array<[ReadonlyArray<string>, { x: number; y: number } | null]>;
declare const appDrags: typeof drags;

declare function showSession(session: number): void;
declare function closeEditor(): void;

test("one Undo in the editor takes back the move or the erase of all selected marks", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, shown, selectBoth, undo } = await openEditor(cleanup);

  await selectBoth();
  await page.mouse.move(500, 250);
  await page.mouse.down();
  await page.mouse.move(530, 260);
  await page.mouse.up();
  await expect.poll(shown).toEqual(["translate(30 -40)", "translate(30 60)"]);
  await undo.click();
  await expect.poll(shown).toEqual(before);
  expect(await undo.isDisabled()).toBe(true);

  await page.locator('[data-mark="b"]').focus();
  await page.keyboard.press("Delete");
  await expect.poll(shown).toEqual([]);
  await undo.click();
  await expect.poll(shown).toEqual(before);
  expect(await page.evaluate(() => heard.map((marks) => marks.length))).toEqual([2, 2, 0, 2]);
});

test("the room editor shows a peer's drag, and tells the peers and the app of its own", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, shown, selectBoth } = await openEditor(cleanup, "/room");

  await expect.poll(shown).toEqual(before);
  await page.evaluate(() => preview("a", 18, 34));
  await expect.poll(shown).toEqual(["translate(18 -16)", "translate(0 50)"]);
  await page.evaluate(() => preview("", 0, 0));
  await selectBoth();
  await page.mouse.move(500, 250);
  await page.mouse.down();
  await page.mouse.move(530, 260);
  expect(await page.evaluate(() => drags.at(-1))).toEqual([["a", "b"], { x: 30, y: 10 }]);
  await page.mouse.up();
  await expect.poll(shown).toEqual(["translate(30 -40)", "translate(30 60)"]);
  expect(await page.evaluate(() => drags.at(-1))).toEqual([["a", "b"], null]);
  expect(await page.evaluate(() => [appDrags.length > 1, appDrags])).toEqual([
    true,
    await page.evaluate(() => drags),
  ]);
});

test("a held move cannot reach a different session or save after unmount", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await openEditor(cleanup);
  const top = page.locator('[data-mark="a"]');

  const hold = async () => {
    await page.mouse.move(350, 200);
    await page.mouse.down();
    await page.mouse.move(650, 400);
    await page.mouse.up();
    await page.keyboard.down("ArrowRight");
    expect(await top.getAttribute("transform")).toBe("translate(1 -50)");
  };

  await page.evaluate(() => showSession(1));
  await page.getByLabel("Room 1").waitFor();
  await hold();
  await page.evaluate(() => showSession(2));
  await page.getByLabel("Room 2").waitFor();
  await page.keyboard.up("ArrowRight");
  expect(await top.getAttribute("transform")).toBe("translate(0 -50)");
  expect(await page.evaluate(() => saved)).toEqual([]);

  await hold();
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => saved)).toEqual([2]);
  await hold();
  await page.evaluate(() => closeEditor());
  await page.keyboard.up("ArrowRight");
  expect(await page.evaluate(() => saved)).toEqual([2]);
});

test("Ctrl+D in the editor copies the selection as one step, and leaves the inputs of the app alone", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, shown, selectBoth, undo } = await openEditor(cleanup);
  const copies = ["translate(16 -34)", "translate(16 66)"];

  await selectBoth();
  await page.keyboard.press("Control+d");
  await expect.poll(shown).toEqual([...before, ...copies]);
  await page.keyboard.press("ArrowRight");
  await expect.poll(shown).toEqual([...before, "translate(17 -34)", "translate(17 66)"]);
  await undo.click();
  await expect.poll(shown).toEqual([...before, ...copies]);
  await page.locator("input").focus();
  await page.keyboard.press("Control+d");
  await undo.click();
  await expect.poll(shown).toEqual(before);
  expect(await undo.isDisabled()).toBe(true);
  expect(await page.evaluate(() => heard.map((marks) => marks.length))).toEqual([4, 4, 4, 2]);
});

test("Ctrl+D in a room selects the copies, and a refusal takes them back and says why", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, shown, selectBoth } = await openEditor(cleanup, "/room");

  await selectBoth();
  await page.keyboard.press("Control+d");
  await expect.poll(shown).toHaveLength(4);

  const pressed = page.locator('[data-mark][aria-pressed="true"]');

  expect(
    await pressed.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-mark"))),
  ).toEqual(["new0", "new1"]);
  await page.keyboard.press("ArrowRight");
  await expect.poll(shown).toEqual([...before, "translate(17 -34)", "translate(17 66)"]);
  await page.evaluate(() => refuse());
  await expect.poll(shown).toEqual(before);
  await page.getByText("The canvas is full.", { exact: true }).waitFor();
  expect(await pressed.count()).toBe(0);
});

test("a hand that slips in a click leaves nothing to undo", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, shown, undo } = await openEditor(cleanup);

  await expect.poll(shown).toEqual(before);
  await page.mouse.move(500, 250);
  await page.mouse.down();
  await page.mouse.move(501, 251);
  await page.mouse.up();
  await page.locator('[data-mark="a"][aria-pressed="true"]').waitFor();
  expect(await shown()).toEqual(before);
  expect(await undo.isDisabled()).toBe(true);
  expect(await page.evaluate(() => heard)).toEqual([]);
});
