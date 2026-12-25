import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { chromium, type Page, type WebSocketRoute } from "playwright";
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
  /** What the server has printed since its last start. */
  readonly printed: () => string;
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

  return { url: await ready.promise, kill, printed: () => printed };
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
    const tab = await tabOf(page);

    await page.goto(url);
    await page.locator("header").waitFor();

    return tab;
  };

  return {
    log: place.log,
    printed: () => server.printed(),
    ann: await open(),
    other: await open(),
    kill: () => server.kill(),
    start: async () => {
      server = await startServer(folder, place, new URL(url).port);
    },
  };
}
