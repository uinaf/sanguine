import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

import { browserName } from "../../browser.ts";
import { fillPage } from "../../fill-page.ts";
import { run } from "../src/run.ts";
import {
  appearance,
  ask,
  button,
  cardsOf,
  festival,
  focusOf,
  lineOf,
  moved,
  node,
  npm,
  openTab,
  presses,
  project,
  refusal,
  runOf,
  settings,
  setupStarter,
  standingServer,
  start,
  statusOf,
  sumWeeks,
} from "./starter-harness.ts";

setupStarter({ effect: false });

test("a kill in the middle of the agent's work loses no card and no title, and its work can be undone", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const first = await start(project, "0", [standingServer]);
  const ann = await openTab(first.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);

  const before = await cardsOf(ann);

  await ann.getByRole("button", { name: ask, exact: true }).click();
  await expect.poll(() => runOf(ann)).toBe(lineOf(`${moved} cards. Not finished Stop Undo`));
  await ann.locator("input").nth(2).fill("Saved before the kill");
  await ann.locator("input").nth(2).press("Enter");
  await expect.poll(() => statusOf(ann)).toBe("Saved");
  await first.kill();
  await ann.getByText("No connection").waitFor();
  await ann.locator("input").nth(8).fill("Written after the kill");
  await ann.locator("input").nth(8).press("Enter");
  await ann.getByText("Kept on this device. No connection").waitFor();

  const second = await start(project, new URL(first.url).port);

  await expect.poll(() => statusOf(ann), { timeout: 30_000 }).toBe("Saved");

  const bob = await openTab(second.url, 1);

  await expect.poll(() => cardsOf(bob)).toHaveLength(12);

  const after = await cardsOf(bob);
  const titles = ["Saved before the kill", "Written after the kill"];

  const byAnn = (cards: Array<string>) =>
    titles.map((title) => cards.filter((card) => card.startsWith(`${title}:`)).length);

  expect(byAnn(after), "each title of Ann, once").toEqual([1, 1]);
  expect(sumWeeks(after), "what the agent saved").toBe(sumWeeks(before) + moved);
  expect(await cardsOf(ann)).toEqual(after);
  expect(await ann.getByRole("alert").count()).toBe(0);
  expect(await runOf(bob), "nobody began again").toBe(
    lineOf(`${moved} cards. Not finished Stop Undo`),
  );

  await ann.getByRole("button", { name: `Undo: ${ask} (run 2)` }).click();
  await expect
    .poll(() => runOf(bob))
    .toBe(lineOf(`Undone by you. Its changes to ${moved} cards are undone`));

  const back = await cardsOf(bob);

  expect(byAnn(back)).toEqual([1, 1]);
  expect(sumWeeks(back)).toBe(sumWeeks(before));
  await ann.getByRole("button", { name: ask, exact: true }).click();
  await expect.poll(() => runOf(bob), { timeout: 30_000 }).toBe(lineOf("12 cards. Finished Undo"));
});

test("two designers and the stylist share a packed festival page through a crash", async () => {
  const copy = await festival();
  const checked = await run(join(node, "bin/node"), [npm, "run", "check"], copy, settings());
  expect(checked, checked.output).toMatchObject({ code: 0 });
  const server = await start(copy, "0", [npm, "start"], 2);
  const [one, two] = server.urls;

  if (!one || !two || one === two) {
    throw new Error("Expected two designer addresses");
  }

  const ada = await openTab(one, 0);
  const bo = await openTab(two, 1);
  onTestFinished(async () => {
    await Promise.all([ada.close(), bo.close()]);
  });
  await bo.setViewportSize({ width: 375, height: 812 });
  await ada.getByText("Editing as Ada").waitFor();
  await bo.getByText("Editing as Bo").waitFor();
  await button(ada, "Create festival page").click();
  await button(bo, "Dune Choir").click();
  await button(bo, "Outline").click();
  await button(bo, "Iris").click();

  const plain = ["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "none"];
  const outlined = ["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "solid"];

  for (const tab of [ada, bo]) {
    await expect.poll(() => appearance(tab, "Dune Choir")).toEqual(outlined);
    await expect
      .poll(() => appearance(tab, "Glass Lake").then(([, fill]) => fill))
      .toBe("rgb(80, 48, 161)");
  }

  await button(ada, "Glass Lake").click();
  await button(ada, "Swap sets").click();
  await expect
    .poll(() =>
      button(bo, "Dune Choir").evaluate(
        (el) =>
          el.getBoundingClientRect().top <
          (document.querySelector('[aria-label="Glass Lake"]')?.getBoundingClientRect().top ?? 0),
      ),
    )
    .toBe(true);
  await button(ada, "Feature the opening set").click();
  await bo.getByText(/Stylist for Ada: finished/u).waitFor();

  for (const tab of [ada, bo]) {
    await expect
      .poll(() => appearance(tab, "Dune Choir").then(([, fill]) => fill))
      .toBe("rgb(80, 48, 161)");
    await expect.poll(() => appearance(tab, "Glass Lake")).toEqual(plain);
    expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }

  await server.kill();
  await ada.getByText("No connection").waitFor();
  await bo.getByText("No connection").waitFor();
  const restarted = await start(copy, "0", [npm, "start"], 2);
  const [, second] = restarted.urls;

  if (!second) {
    throw new Error("Missing Bo’s editor after restart");
  }

  await Promise.all([ada.goto(restarted.url), bo.goto(second)]);
  await bo.getByText("Editing as Bo").waitFor();
  await ada.getByText("Editing as Ada").waitFor();

  for (const tab of [ada, bo]) {
    await tab.getByText(/Stylist for Ada: finished/u).waitFor();
    expect(await appearance(tab, "Glass Lake")).toEqual(plain);
    expect((await appearance(tab, "Dune Choir"))[1]).toBe("rgb(80, 48, 161)");
  }

  await button(bo, "Glass Lake").click();
  await button(bo, "Outline").click();
  await expect.poll(() => appearance(ada, "Glass Lake")).toEqual(outlined);
  await ada.getByRole("button", { name: /^Undo run /u }).click();

  for (const tab of [ada, bo]) {
    await tab.getByText(/Stylist for Ada: undone/u).waitFor();
    await tab.getByText("Later changes kept: 1").waitFor();
    expect(await appearance(tab, "Glass Lake")).toEqual(outlined);
    expect(await appearance(tab, "Dune Choir")).toEqual(outlined);
  }
});

test("a designer can create and style a packed festival page with the keyboard", async ({
  skip,
}) => {
  skip(process.platform === "darwin" && browserName() === "webkit", "Tab skips buttons there");
  const server = await start(await festival());
  const ada = await openTab(server.url, 0);
  onTestFinished(() => ada.close());
  await button(ada, "Create festival page").waitFor();
  await presses(ada, button(ada, "Create festival page"), "Enter");
  const set = button(ada, "Dune Choir");
  await set.waitFor();
  await presses(ada, set, "Enter");
  await expect.poll(() => set.getAttribute("aria-pressed")).toBe("true");

  const ring = () =>
    set.evaluate((element) => Number.parseFloat(getComputedStyle(element).outlineWidth));

  const focused = await ring();
  await presses(ada, ada.getByRole("textbox", { name: "Artist" }), "ControlOrMeta+A");
  expect(focused, "keyboard focus has a thicker ring than selection alone").toBeGreaterThan(
    await ring(),
  );
  await ada.keyboard.type("Blue Hour");
  await ada.keyboard.press("Enter");
  await presses(ada, button(ada, "Outline"), "Space");
  await presses(ada, button(ada, "Iris"), "Enter");
  await expect
    .poll(() => appearance(ada, "Blue Hour"))
    .toEqual(["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "solid"]);
  await presses(ada, button(ada, "Swap sets"), "Space");
  await presses(ada, button(ada, "Feature the opening set"), "Enter");
  await ada.getByText(/Stylist for Ada: finished/u).waitFor();
  expect((await appearance(ada, "Blue Hour"))[1]).toBe("rgb(80, 48, 161)");
});

test("a person with only a keyboard can do all of it", async ({ skip }) => {
  skip(process.platform === "darwin" && browserName() === "webkit", "Tab skips buttons there");
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const server = await start(project, "0", [standingServer]);
  const page = await openTab(server.url, 0);
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await button("Add 12 cards").waitFor();
  await presses(page, button("Add 12 cards"), "Enter");
  await expect.poll(() => cardsOf(page)).toHaveLength(12);
  expect(await focusOf(page)).toBe("Plan");
  await presses(page, button(ask), "Space");
  await expect.poll(() => runOf(page)).toBe(lineOf(`${moved} cards. Not finished Stop Undo`));
  expect(await focusOf(page)).toBe(ask);
  await presses(page, button(`Stop: ${ask} (run 2)`), "Enter");
  await expect.poll(() => runOf(page)).toBe(lineOf(`${moved} cards. Stopped by you Undo`));
  expect(await focusOf(page)).toContain(ask);
  await presses(page, button(`Undo: ${ask} (run 2)`), "Enter");
  await expect
    .poll(() => runOf(page))
    .toBe(lineOf(`Undone by you. Its changes to ${moved} cards are undone`));
  expect(await focusOf(page)).toContain(ask);

  const card = page.locator("article").nth(5);
  const before = await card.locator("input").inputValue();
  const title = card.getByRole("textbox", { name: `Title of ${before}` });

  await presses(page, title, "ControlOrMeta+A");
  await page.keyboard.type("Only with keys");
  await page.keyboard.press("Enter");
  await expect.poll(() => cardsOf(page)).toContainEqual(expect.stringMatching(/^Only with keys/u));
  expect(await focusOf(page), "after Enter in a title").toBe("Title of Only with keys");

  const titleInput = card.locator("input");

  await titleInput.fill("Throw this away");
  await titleInput.press("Escape");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");
  expect(await focusOf(page), "after Escape in a title").toBe("Title of Only with keys");

  await titleInput.fill("Composing");
  await titleInput.evaluate((element) => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
  });
  expect(await titleInput.inputValue()).toBe("Composing");
  await titleInput.press("Escape");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");

  await titleInput.fill("   ");
  await titleInput.press("Enter");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");
  expect(await cardsOf(page)).toContainEqual(expect.stringMatching(/^Only with keys/u));

  const [earlier, later] = ["One week earlier", "One week later"].map((name) =>
    card.getByRole("button", { name: `${name}: Only with keys` }),
  );

  if (earlier === undefined || later === undefined) {
    throw new Error("the card has no buttons");
  }

  const week = async () =>
    Number(/\d+/u.exec((await card.locator("span").textContent()) ?? "")?.[0]);

  expect(await week()).toBe(3);

  for (let now = 3; now > 1; now -= 1) {
    await presses(page, earlier, "Enter");
    await expect.poll(week).toBe(now - 1);
  }

  expect(await focusOf(page), "on a button that can do no more").toBe(
    "One week earlier: Only with keys",
  );
  await presses(page, later, "Space");
  await expect.poll(week).toBe(2);
  await expect.poll(() => statusOf(page)).toBe("Saved");
});

test("a refused festival page title survives selecting a different component on blur", async () => {
  const server = await start(await festival());
  const ada = await openTab(server.url, 0);
  onTestFinished(() => ada.close());
  await button(ada, "Create festival page").click();
  const banner = ada.getByRole("textbox", { name: "Festival name" });

  await banner.waitFor();
  await expect.poll(() => statusOf(ada)).toBe("Saved");
  await banner.evaluate((input) => input.removeAttribute("maxlength"));
  await banner.fill("x".repeat(600_000));
  await banner.press("Enter");
  await ada.locator(".unsaved").first().waitFor();

  await button(ada, "Glass Lake").click();
  const artist = ada.getByRole("textbox", { name: "Artist" });
  const draft = "  Blue Hour  ";
  await artist.fill(draft);
  await button(ada, "Dune Choir").click();
  await ada.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await artist.inputValue()).toBe("Dune Choir");
  await button(ada, "Glass Lake").click();
  expect(await artist.inputValue()).toBe(draft);
  await ada.getByText("Unsaved name. Press Enter to retry or Escape to discard.").waitFor();
  await ada.getByRole("button", { name: /^Drop it:/u }).click();
  await expect.poll(() => ada.locator(".unsaved").count()).toBe(0);
  await artist.press("Enter");
  await button(ada, "Blue Hour").waitFor();
  await expect.poll(() => statusOf(ada)).toBe("Saved");
});

test("a refused week and title say why, keep the raw draft, and stay off the cards", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const server = await start(project);
  const ann = await openTab(server.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);
  await expect.poll(() => statusOf(ann)).toBe("Saved");

  const filler = ann.getByLabel("Title of Open it to everybody", { exact: true });

  await filler.fill("x".repeat(600_000));
  await filler.press("Enter");
  await ann.locator(".unsaved").first().waitFor();

  const earlier = ann.getByRole("button", {
    name: "One week earlier: Sketch the first screen",
  });

  await earlier.click();
  await ann.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await ann.locator("article", { has: earlier }).locator(".week span").textContent()).toBe(
    "Week 2",
  );
  expect(await earlier.evaluate((element) => element === document.activeElement)).toBe(true);
  expect(await ann.locator("article [role=alert]").count()).toBe(0);

  const titleInput = ann.getByLabel("Title of Write down their needs", { exact: true });
  const draft = "  A title that cannot be saved  ";

  await titleInput.fill(draft);
  await titleInput.press("Enter");
  await expect.poll(() => titleInput.inputValue()).toBe(draft);
  await expect.poll(() => ann.getByRole("alert").filter({ hasText: refusal }).count()).toBe(1);
  expect(await titleInput.evaluate((element) => element === document.activeElement)).toBe(true);
  expect(await ann.locator("article [role=alert]").count()).toBe(0);
  await ann.getByRole("button", { name: /^Drop it:/u }).click();
  await expect.poll(() => ann.locator(".unsaved").count()).toBe(0);
  await titleInput.focus();
  await titleInput.press("Tab");
  expect(await titleInput.inputValue(), "leaving the restored draft does not send it").toBe(draft);
  await titleInput.press("Enter");
  await ann.getByLabel(`Title of ${draft.trim()}`, { exact: true }).waitFor();
  await expect.poll(() => statusOf(ann)).toBe("Saved");
});

test("a refused add says why, stays off the cards, and keeps the heading focused", async ({
  onTestFailed,
}) => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const first = await start(project);
  const ann = await openTab(first.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);
  await expect.poll(() => statusOf(ann)).toBe("Saved");
  await first.kill();
  await ann.getByText("No connection").waitFor();

  await fillPage(ann, "plan");

  await ann.close();
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const second = await start(project, new URL(first.url).port);
  const errors: Array<string> = [];

  ann.context().on("weberror", (problem) => errors.push(problem.error().message));

  const fresh = await openTab(second.url, 0);

  onTestFailed(async () => {
    const status = await statusOf(fresh).catch((error: unknown) => `unavailable: ${String(error)}`);

    throw new Error(
      `The fresh starter tab had status ${JSON.stringify(status)} and page errors ${JSON.stringify(errors)}`,
    );
  });

  await fresh.locator(".unsaved").first().waitFor();
  await fresh.getByRole("button", { name: "Add 12 cards" }).click();
  await fresh.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await cardsOf(fresh)).toHaveLength(0);
  expect(await fresh.locator("h1").evaluate((element) => element === document.activeElement)).toBe(
    true,
  );
});
