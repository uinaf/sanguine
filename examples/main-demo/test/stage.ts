import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { chromium, type Page } from "playwright";
import { onTestFinished } from "vite-plus/test";

import type { Log, Weeks } from "./log.ts";
import type { Place } from "./places.ts";

const deadlineMs = 15_000;

export type Tab = {
  readonly weeks: () => Promise<Weeks>;
  readonly status: () => Promise<string>;
  readonly button: (name: string) => Promise<"on" | "off">;
  readonly clicks: (name: string) => Promise<void>;
  readonly sets: (title: string, week: number) => Promise<void>;
  /** How often the page was loaded. */
  readonly loads: () => number;
};

export type Stage = {
  readonly log: () => Promise<Log>;
  readonly ann: Tab;
  readonly other: Tab;
  readonly kill: () => Promise<void>;
  readonly start: () => Promise<void>;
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

function tabOf(page: Page): Tab {
  let loads = 0;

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
    clicks: (name) => page.getByRole("button", { name }).click(),
    sets: async (title, week) => {
      await page.getByLabel(`Week of ${title}`, { exact: true }).selectOption(String(week));
    },
  };
}

async function startServer(folder: string, { program, settings }: Place, port: string) {
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", program)], {
    ...{ cwd: folder, env: { ...process.env, ...settings, PORT: port } },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const ready = Promise.withResolvers<string>();
  const ended = Promise.withResolvers<void>();
  let printed = "";

  const read = (text: string) => {
    printed += text;

    const url = /http:\/\/localhost:\d+/u.exec(printed)?.[0];

    if (url !== undefined) {
      ready.resolve(url);
    }
  };

  child.stdout.setEncoding("utf8").on("data", read);
  child.stderr.setEncoding("utf8").on("data", read);
  child.once("close", () => {
    ready.reject(new Error(`the server ended: ${printed}`));
    ended.resolve();
  });

  const kill = async () => {
    child.kill("SIGKILL");
    await ended.promise;
  };

  onTestFinished(kill);

  return { url: await ready.promise, kill };
}

/** The demo in two real tabs of one browser, with a real server and a real database. */
export async function setStage(openPlace: (folder: string) => Promise<Place>): Promise<Stage> {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-demo-"));

  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  const place = await openPlace(folder);
  let server = await startServer(folder, place, "0");
  const { url } = server;
  const browser = await chromium.launch();

  onTestFinished(() => browser.close());

  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });

  const open = async () => {
    const page = await context.newPage();
    const tab = tabOf(page);

    await page.goto(url);
    await page.locator("header").waitFor();

    return tab;
  };

  return {
    log: place.log,
    ann: await open(),
    other: await open(),
    kill: () => server.kill(),
    start: async () => {
      server = await startServer(folder, place, new URL(url).port);
    },
  };
}
