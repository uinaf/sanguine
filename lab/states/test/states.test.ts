import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { listenToThePage } from "../../../examples/main-demo/test/listen.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { startStates } from "../src/server.ts";
import { type State, states } from "../src/states.ts";

const root = join(import.meta.dirname, "../../..");
const mostTabs = 30;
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

async function open({ name }: State, width = 1000) {
  const page = await (browser ?? expect.fail("no browser runs")).newPage({
    viewport: { width, height: 700 },
  });

  onTestFinished(() => page.close());

  const heard: Array<string> = [];

  await page.exposeFunction("sayAloud", (words: string) => heard.push(words));
  await page.addInitScript(listenToThePage);
  await page.goto(`${url}/?state=${name}`);

  return { page, heard };
}

const wordsOf = (page: Page): Promise<Array<string>> =>
  page.locator("p").evaluateAll((all) =>
    all.flatMap((each) => {
      const words = document.importNode(each, true);

      words.querySelectorAll("button").forEach((button) => {
        button.remove();
      });

      return words.textContent === "" ? [] : [words.textContent];
    }),
  );

const buttonsOf = (page: Page): Promise<Array<string>> =>
  page.getByRole("button", { disabled: false }).allInnerTexts();

const says = async (page: Page, { says: wanted }: State): Promise<void> => {
  await expect.poll(() => wordsOf(page), { timeout: 15_000 }).toEqual(wanted);
};

test.for(states)("$name says how it is, and a screen reader hears it", async (state) => {
  const { page, heard } = await open(state);

  await says(page, state);
  expect(await buttonsOf(page)).toEqual(state.buttons ?? []);

  if (state.group === "The canvas" || state.name === "before-opening") {
    return;
  }

  const isHeard = () => state.says.every((words) => heard.some((each) => each.startsWith(words)));

  await expect.poll(isHeard, { timeout: 5000, message: `heard: ${heard.join(" | ")}` }).toBe(true);
});

test("two tabs of one browser can show the same state", async () => {
  const context = await (browser ?? expect.fail("no browser runs")).newContext();

  onTestFinished(() => context.close());

  for (const _ of ["first", "second"]) {
    const page = await context.newPage();

    await page.goto(`${url}/?state=why-offline`);
    await expect.poll(() => wordsOf(page), { timeout: 15_000 }).toEqual(["No connection"]);
  }
});

test("a reload leaves nothing of the visit before it in the browser", async () => {
  const context = await (browser ?? expect.fail("no browser runs")).newContext();

  onTestFinished(() => context.close());

  const page = await context.newPage();
  const kept = () => page.evaluate(async () => (await indexedDB.databases()).length);

  for (const _ of ["first", "second"]) {
    await page.goto(`${url}/?state=canvas-with_cards`);
    await expect.poll(() => wordsOf(page), { timeout: 15_000 }).toEqual(["Saved"]);
  }

  await expect.poll(kept).toBe(1);
});

test.for(states.filter(({ buttons = [] }) => buttons.length > 0))(
  "in $name, each button can be pressed without a mouse, and the focus stays",
  async (state) => {
    for (const name of state.buttons ?? []) {
      const { page } = await open(state);
      const button = page.getByRole("button", { name, exact: true });

      await says(page, state);

      for (let tabs = 0; tabs < mostTabs; tabs += 1) {
        if (await button.evaluate((element) => element === document.activeElement)) {
          break;
        }

        await page.keyboard.press("Tab");
      }

      await page.keyboard.press("Enter");
      await expect.poll(() => button.count(), { message: "the button did its work" }).toBe(0);

      const isLost = await page.evaluate(() => document.activeElement === document.body);

      expect(isLost ? "lost" : "stays", "the focus").toBe(
        state.losesFocusAfter?.includes(name) === true ? "lost" : "stays",
      );
    }
  },
);

test.for(states)("$name fits on a narrow screen", async (state) => {
  const { page } = await open(state, 390);

  await says(page, state);

  const cutOff = await page
    .locator("p, button, h1")
    .evaluateAll((all) =>
      all
        .filter((each) => each.getBoundingClientRect().right > innerWidth)
        .map(({ textContent }) => textContent),
    );

  expect(cutOff).toEqual([]);
});

test.for(states)("the proof of $name is a test that exists", async ({ proof }) => {
  if ("gap" in proof) {
    expect(proof.gap).not.toBe("");

    return;
  }

  const [file = "", title = ""] = proof.test.split(" > ");

  expect(title).not.toBe("");
  expect(await readFile(join(root, file), "utf8")).toContain(title);
});
