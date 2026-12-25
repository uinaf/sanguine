import { setTimeout as sleep } from "node:timers/promises";

import { startApp } from "@sanguine.build/testing";
import type { Page, WebSocketRoute } from "playwright";
import { onTestFinished } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import type { Log, Weeks } from "./log.ts";
import type { Way } from "./places.ts";

const deadlineMs = 15_000;

export type Tab = {
  readonly weeks: () => Promise<Weeks>;
  readonly status: () => Promise<string>;
  readonly button: (name: string) => Promise<"on" | "off">;
  readonly clicks: (name: string) => Promise<void>;
  readonly sets: (title: string, week: number) => Promise<void>;
  /** The line of the newest run without times, and the buttons beside it. */
  readonly run: () => Promise<string>;
  /** What the undo of the newest run left alone. */
  readonly kept: () => Promise<string>;
  /** Only this tab loses its connection, and gets none until `connects`. */
  readonly disconnects: () => Promise<void>;
  readonly connects: () => void;
  /** The server hears this tab, and its answers get lost until the next connection. */
  readonly goesDeaf: () => void;
  /** How often the page was loaded. */
  readonly loads: () => number;
};

export type Stage = {
  readonly log: () => Promise<Log>;
  /** What the agent prints when its run was undone under its hands. */
  readonly cutOff: string;
  /** What the server has printed since its last start. */
  readonly printed: () => string;
  readonly ann: Tab;
  readonly other: Tab;
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
  /** The insert of this entry takes long from the next start on. Only for a killed server. */
  readonly slowDown: (position: number, last?: number) => Promise<void>;
  /** The server is inside such an insert. */
  readonly isInside: () => Promise<boolean>;
  readonly speedUp: () => Promise<void>;
};

/** Looks until it finds what is wanted, and gives what it saw last. */
export async function lookFor(read: () => Promise<string>, wanted: string): Promise<string> {
  const deadline = performance.now() + deadlineMs;
  let seen = await read();

  while (seen !== wanted && performance.now() < deadline) {
    await sleep(20);
    seen = await read();
  }

  return seen;
}

async function tabOf(page: Page): Promise<Tab> {
  const sockets = new Set<WebSocketRoute>();
  const newest = page.locator(".runs > li").first();
  const deaf = new Set<WebSocketRoute>();
  let isCut = false;
  let loads = 0;

  await page.routeWebSocket(/.*/u, async (socket) => {
    if (isCut) {
      await socket.close();
    } else {
      const server = socket.connectToServer();

      server.onMessage((message) => {
        if (!deaf.has(socket)) {
          socket.send(message);
        }
      });
      sockets.add(socket);
    }
  });

  page.setDefaultTimeout(deadlineMs);
  page.on("load", () => {
    loads += 1;
  });

  return {
    loads: () => loads,
    weeks: async () =>
      Object.fromEntries(
        await page
          .locator("article")
          .evaluateAll((cards) =>
            cards.map((card): [string, number] => [
              card.querySelector("h2")?.textContent ?? "",
              Number(card.querySelector("select")?.value),
            ]),
          ),
      ),
    status: async () => (await page.locator("header [role=status]").textContent()) ?? "",
    button: async (name) => ((await page.getByRole("button", { name }).isEnabled()) ? "on" : "off"),
    run: async () => {
      const [words = "", ...buttons] = await newest.locator("> span, > button").allTextContents();

      return [words.replaceAll(/ \d\d:\d\d(?: [AP]M)?/gu, ""), ...buttons].join(" | ");
    },
    kept: async () => (await newest.locator("li").allTextContents()).toSorted().join(" | "),
    disconnects: async () => {
      isCut = true;
      await Promise.all([...sockets].map((socket) => socket.close()));
      sockets.clear();
    },
    connects: () => {
      isCut = false;
    },
    goesDeaf: () => {
      for (const socket of sockets) {
        deaf.add(socket);
      }
    },
    clicks: (name) => page.getByRole("button", { name }).first().click(),
    sets: async (title, week) => {
      await page.getByLabel(`Week of ${title}`, { exact: true }).selectOption(String(week));
    },
  };
}

/** The demo in two real tabs of one browser, with a real server and a real database. */
export async function setStage({ sdk, openPlace }: Way): Promise<Stage> {
  const { program, settings, readLog, settle, slowDown, speedUp, isInside } = await openPlace();

  const app = await startApp(new URL(`../${sdk.folder}/${program}`, import.meta.url), {
    env: settings,
  });

  onTestFinished(() => app[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });

  const open = async () => {
    const page = await context.newPage();
    const tab = await tabOf(page);

    await page.goto(app.url);
    await page.locator("header").waitFor();

    return tab;
  };

  return {
    log: async () => {
      await settle();

      return readLog(app.folder);
    },
    cutOff: sdk.cutOff,
    printed: app.output,
    ann: await open(),
    other: await open(),
    ...{ kill: app.kill, start: app.start },
    slowDown: (position, last) => slowDown(app.folder, position, last),
    isInside: () => isInside(app.url),
    speedUp: () => speedUp(app.folder),
  };
}
