import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { type Browser, chromium, type Page } from "playwright";
import { number, object, parse } from "valibot";
import { expect, vi } from "vite-plus/test";

import { thisCheckout } from "../../../tools/checkout.ts";
import { reservePort } from "../../bench/port.ts";
import { type Command, commands } from "../src/commands.ts";
import { openPanel, type Panel } from "../src/panel.ts";

const run = promisify(execFile);
const deadlineMs = 25_000;

export const main = join(import.meta.dirname, "../main.ts");

type Heard = { readonly at: number; readonly what: string; readonly edit?: number | undefined };

export type Place = { readonly x: number; readonly y: number };

/** The sample app in a tab, and what its socket did, seen by the browser. */
export type App = {
  readonly page: Page;
  readonly heard: ReadonlyArray<Heard>;
  readonly shows: (status: string) => Promise<void>;
  /** Gives the place where the card must stand after that. */
  readonly drags: () => Promise<Place>;
};

export type Scene = {
  readonly panel: Panel;
  readonly port: number;
  readonly file: string;
  readonly page: Page;
  readonly opensApp: () => Promise<App>;
  readonly presses: (name: string) => Promise<void>;
  readonly types: (...words: ReadonlyArray<string>) => Promise<string>;
  readonly entries: () => number;
  readonly isServerUp: () => Promise<boolean>;
};

/** Does not need the running test, so several can wait at the same time. */
export const eventually = (
  check: () => Promise<void> | void,
  timeout = deadlineMs,
): Promise<void> => vi.waitFor(check, { timeout, interval: 50 });

/** Waits as long as the replay goes on, so a slow computer only takes longer. */
export async function playsToTheEnd(page: Page, stillMs = deadlineMs): Promise<void> {
  const clock = page.locator("#clock");
  let now = await clock.textContent();

  while (!/moment (?<last>\d+) of \k<last>\./u.test(now ?? "")) {
    const before = now;

    await eventually(async () => {
      now = await clock.textContent();
      expect(now, "the replay stands still").not.toBe(before);
    }, stillMs);
  }
}

const bytesOf = (payload: string | Buffer): Uint8Array => new Uint8Array(Buffer.from(payload));

async function openApp(browser: Browser, address: string): Promise<App> {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const heard: Array<Heard> = [];

  const note = (what: string, edit?: number): void => {
    heard.push({ at: performance.now(), what, edit });
  };

  page.on("websocket", (socket) => {
    note("opened");
    socket.on("close", () => {
      note("closed");
    });
    socket.on("framesent", ({ payload }) => {
      const message = decodeClientMessage(bytesOf(payload));
      const kind = message.ok ? message.value.kind : undefined;

      note(`sent ${kind?.case}`, kind?.case === "edit" ? kind.value.number : undefined);
    });
    socket.on("framereceived", ({ payload }) => {
      const message = decodeServerMessage(bytesOf(payload));
      const kind = message.ok ? message.value.kind : undefined;

      note(`got ${kind?.case}`, kind?.case === "answer" ? kind.value.editNumber : undefined);
    });
  });

  await page.goto(address);

  return {
    ...{ page, heard },
    shows: async (status) => {
      await eventually(async () => {
        expect(await page.locator("#status").textContent(), "the status").toBe(status);
      });
    },
    drags: async () => {
      const box = await page.locator("#card").boundingBox();

      if (box === null) {
        throw new Error("the app shows no card");
      }

      await page.mouse.move(box.x + 10, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(box.x + 50, box.y + 30, { steps: 3 });
      await page.mouse.up();

      return { x: box.x + 40, y: box.y + 20 };
    },
  };
}

/** The panel, the shipped server and a real browser, with a folder of their own. */
export async function withPanel(
  play: (scene: Scene) => Promise<void>,
  table: ReadonlyArray<Command> = commands,
): Promise<void> {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-panel-"));
  const { port, free } = await reservePort();
  const file = join(storage, "lab.db");
  const checkout = thisCheckout().id;
  const panel = await openPanel({ checkout, port, storage, commands: table });
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage();

    await page.goto(`${panel.address}/panel`);
    await play({
      ...{ panel, port, file, page },
      opensApp: () => openApp(browser, panel.address),
      presses: async (name) => {
        const label = commands.find((command) => command.name === name)?.label ?? name;
        const button = page.getByRole("button", { name: label, exact: true });
        const answered = page.waitForResponse((response) => response.url().endsWith(`/do/${name}`));

        await button.click();
        expect((await answered).status()).toBe(200);
      },
      types: async (...words) => {
        const { stdout } = await run(process.execPath, [main, ...words], {
          env: { ...process.env, SANGUINE_PORT: String(port) },
        });

        return stdout;
      },
      entries: () => {
        const database = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

        try {
          return parse(
            object({ count: number() }),
            database.prepare("SELECT count(*) AS count FROM entry").get(),
          ).count;
        } finally {
          database.close();
        }
      },
      isServerUp: () =>
        fetch(`${panel.address}/health`).then(
          ({ ok }) => ok,
          () => false,
        ),
    });
  } finally {
    await browser.close();
    await panel.close();
    await rm(storage, { recursive: true, force: true });
    free();
  }
}
