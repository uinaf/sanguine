import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { startStates } from "../src/server.ts";

type Seen = { asked: Array<number>; got: number; hasTurns: boolean };

declare global {
  var seen: Seen | undefined;
  var fail: ((error: Error) => void) | undefined;
}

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

const script = (backend: string): string => `
  import { openPasses } from "/packages/client/src/passes.ts";
  import { openTurns } from "/packages/client/src/browser/turns.ts";

  const clock = {
    sleep: (ms, stopped) =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);

        stopped.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        });
      }),
  };

  const turns = openTurns();
  const passes = openPasses({
    turns, clock, random: () => 1, report: () => {},
    getPass: () => {
      seen.asked.push(Date.now());

      return (${backend})(seen.asked.length);
    },
  });

  const seen = { asked: [], got: 0, hasTurns: turns !== undefined };

  globalThis.seen = seen;
  passes.next().then(() => {
    seen.got = Date.now();
  });
`;

const newContext = async (): Promise<BrowserContext> => {
  const context = await (browser ?? expect.fail("no browser runs")).newContext();

  onTestFinished(() => context.close());

  return context;
};

async function openTab(context: BrowserContext, backend: string): Promise<Page> {
  const page = await context.newPage();

  await page.goto(`${url}/states/list`);
  await page.addScriptTag({ type: "module", content: script(backend) });

  return page;
}

const seenIn = (page: Page): Promise<Seen> =>
  page.evaluate(async () => {
    while (globalThis.seen === undefined) {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }

    return globalThis.seen ?? { asked: [], got: 0, hasTurns: false };
  });

const asks = (page: Page, count: number) =>
  expect.poll(async () => (await seenIn(page)).asked.length).toBe(count);

const gets = (page: Page) =>
  expect.poll(async () => (await seenIn(page)).got, { timeout: 10_000 }).toBeGreaterThan(0);

test("a tab whose backend never answers holds up another tab for two seconds only", async () => {
  const context = await newContext();
  const silent = await openTab(context, "() => new Promise(() => {})");

  await asks(silent, 1);

  const other = await openTab(context, "async () => 'a pass'");

  await gets(other);

  const { asked, got } = await seenIn(other);
  const [start = 0] = (await seenIn(silent)).asked;

  expect(asked).toHaveLength(1);
  expect(got - start, "it waited for its turn").toBeGreaterThan(1500);
  expect((await seenIn(silent)).got).toBe(0);
});

test("a tab hears from another one how long to wait", async () => {
  const context = await newContext();

  const first = await openTab(
    context,
    "(call) => call === 1 ? new Promise((_, fail) => { globalThis.fail = fail; }) : 'a pass'",
  );

  await asks(first, 1);

  const other = await openTab(context, "async () => 'a pass'");

  await seenIn(other);

  const failed = await first.evaluate(() => {
    globalThis.fail?.(new Error("away"));

    return Date.now();
  });

  await gets(first);
  await gets(other);

  const { asked } = await seenIn(other);

  expect(asked).toHaveLength(1);
  expect((asked[0] ?? 0) - failed, "ms after the failure").toBeGreaterThan(900);
});

test("a browser without Web Locks asks alone", async () => {
  const context = await newContext();

  await context.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, "locks");
  });

  const page = await openTab(context, "async () => 'a pass'");

  await gets(page);
  expect((await seenIn(page)).hasTurns).toBe(false);
});
