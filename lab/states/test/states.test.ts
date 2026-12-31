import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { listenToThePage } from "../../../examples/main-demo/test/listen.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { startStates } from "../src/server.ts";
import { type State, states } from "../src/states.ts";
import { watchPage } from "./evidence.ts";

const root = join(import.meta.dirname, "../../..");
const mostTabs = 30;
const patienceMs = 15_000;
let url = "";
let close = async () => {};
let browser: Browser | undefined;

beforeAll(async () => {
  const server = await startStates(0);

  ({ url } = server);
  browser = await launchBrowser();
  close = async () => {
    await browser?.close();
    await server[Symbol.asyncDispose]();
  };
});

afterAll(() => close());

function listenToChangedAlerts() {
  new MutationObserver((changes) => {
    const alerts = new Set<Element>();

    for (const { target } of changes) {
      const parent = target.parentElement;
      const alert = parent?.closest('[role="alert"]');

      if (alert && !parent?.closest('[aria-atomic="false"], [aria-live="off"]')) {
        alerts.add(alert);
      }
    }

    for (const alert of alerts) {
      const heard = document.importNode(alert, true);

      heard.querySelectorAll('[aria-live="off"]').forEach((quiet) => quiet.remove());
      sayAloud(heard.textContent ?? "").catch(reportError);
    }
  }).observe(document, { subtree: true, characterData: true });
}

async function open({ name }: State, finished: typeof onTestFinished) {
  const page = await (browser ?? expect.fail("no browser runs")).newPage({
    viewport: { width: 1000, height: 700 },
    ...{ locale: "en-GB", timezoneId: "UTC" },
  });

  const evidence = await watchPage(page);

  finished(async ({ task }) => {
    if (task.result?.state === "fail") {
      await evidence.keep(task.name);
    }

    await page.close();
  });

  const heard: Array<string> = [];

  await page.exposeFunction("sayAloud", (words: string) => heard.push(words));
  await page.addInitScript(listenToThePage);
  await page.addInitScript(listenToChangedAlerts);
  await page.goto(`${url}/?state=${name}`);

  return { page, heard };
}

const wordsOf = (page: Page): Promise<Array<string>> =>
  page.locator("p, .runs > li > span, .kept > li").evaluateAll((all) =>
    all.flatMap((each) => {
      const words = document.importNode(each, true);

      words.querySelectorAll("button").forEach((button) => {
        button.remove();
      });

      return words.textContent === "" ? [] : [words.textContent];
    }),
  );

const buttonsOf = (page: Page): Promise<Array<string | null>> =>
  page
    .getByRole("button", { disabled: false })
    .evaluateAll((all) => all.map((each) => each.getAttribute("aria-label") ?? each.textContent));

const says = async (
  page: Page,
  wanted: ReadonlyArray<string>,
  check: typeof expect,
): Promise<void> => {
  await check.poll(() => wordsOf(page), { timeout: patienceMs }).toEqual(wanted);
};

test.concurrent.for(states)(
  "$name says how it is, a screen reader hears it, and it fits on a narrow screen",
  async (state, { onTestFinished: finished, expect: check }) => {
    const { page, heard } = await open(state, finished);

    const { buttons = [], hears = state.says } = state;

    await says(page, state.says, check);
    await check
      .poll(() => buttonsOf(page), { timeout: patienceMs })
      .toEqual(buttons.map(({ name }) => name));

    const isHeard = () => hears.every((words) => heard.some((each) => each.startsWith(words)));

    await check.poll(isHeard, { timeout: 5000, message: `heard: ${heard.join(" | ")}` }).toBe(true);

    await page.setViewportSize({ width: 390, height: 700 });

    const cutOff = await page
      .locator("p, button, h1, .runs span, .kept li")
      .evaluateAll((all) =>
        all
          .filter((each) => each.getBoundingClientRect().right > innerWidth)
          .map(({ textContent }) => textContent),
      );

    check(cutOff, "what a narrow screen cuts off").toEqual([]);
  },
);

test("Tab goes through the cards as a person sees them, and a card that moves keeps the focus", async () => {
  const page = await (browser ?? expect.fail("no browser runs")).newPage();

  onTestFinished(() => page.close());

  const focus = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

  const next = async () => {
    await page.keyboard.press("Tab");
    const move = await focus();
    await page.keyboard.press("Tab");
    const title = await focus();
    await page.keyboard.press("Tab");

    const week = await focus();
    const card = week?.replace(/^Week of /u, "");
    expect(move).toBe(`Move ${card} with the arrow keys`);
    expect(title).toBe(`Title of ${card}`);

    return week;
  };

  await page.goto(`${url}/?state=canvas-card_moves`);
  await says(page, ["Saved"], expect);
  expect([await next(), await next(), await next()]).toEqual([
    "Week of Borrow the tents",
    "Week of Find a stage",
    "Week of Choose the date",
  ]);

  const tents = page.getByLabel("Week of Borrow the tents");
  const leftOf = async () => (await tents.boundingBox())?.x ?? 0;
  const before = await leftOf();

  await tents.focus();
  await tents.selectOption("11");
  await expect.poll(leftOf).toBe(before + 630);
  expect(await focus(), "while the card moves").toBe("Week of Borrow the tents");
  await page.locator("h1").focus();
  expect([await next(), await next(), await next()], "after the move").toEqual([
    "Week of Find a stage",
    "Week of Choose the date",
    "Week of Borrow the tents",
  ]);
});

test("two tabs of one browser can show the same state", async () => {
  const context = await (browser ?? expect.fail("no browser runs")).newContext();

  onTestFinished(() => context.close());

  for (const _ of ["first", "second"]) {
    const page = await context.newPage();

    await page.goto(`${url}/?state=canvas-with_cards`);
    await expect.poll(() => wordsOf(page), { timeout: patienceMs }).toEqual(["Saved"]);
  }
});

test("a reload leaves nothing of the visit before it in the browser", async () => {
  const context = await (browser ?? expect.fail("no browser runs")).newContext();

  onTestFinished(() => context.close());

  const page = await context.newPage();
  const kept = () => page.evaluate(async () => (await indexedDB.databases()).length);

  for (const _ of ["first", "second"]) {
    await page.goto(`${url}/?state=canvas-with_cards`);
    await expect.poll(() => wordsOf(page), { timeout: patienceMs }).toEqual(["Saved"]);
  }

  await expect.poll(kept).toBe(1);
});

const presses = states.flatMap((state) =>
  (state.buttons ?? []).map((button) => ({ state, button, name: state.name, press: button.name })),
);

test.concurrent.for(presses)(
  'in $name, "$press" works without a mouse, and the focus stays',
  async ({ state, button: { name, then } }, { onTestFinished: finished, expect: check }) => {
    const { page } = await open(state, finished);
    const button = page.getByRole("button", { name, exact: true });

    await says(page, state.says, check);

    for (let tabs = 0; tabs < mostTabs; tabs += 1) {
      if (await button.evaluate((element) => element === document.activeElement)) {
        break;
      }

      await page.keyboard.press("Tab");
    }

    await page.keyboard.press("Enter");
    await says(page, then, check);

    const isLost = await page.evaluate(() => document.activeElement === document.body);

    check(isLost, "the focus is lost").toBe(false);
  },
);

test.for(states)("the proof of $name is a test that exists", async ({ proof }) => {
  if ("gap" in proof) {
    expect(proof.gap).not.toBe("");

    return;
  }

  const [file = "", title = ""] = proof.test.split(" > ");

  expect(title).not.toBe("");
  expect(await readFile(join(root, file), "utf8")).toContain(title);
});
