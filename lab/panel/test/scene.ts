import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { type Browser, chromium, type Page } from "playwright";
import { number, object, parse } from "valibot";
import { expect } from "vite-plus/test";

import { thisCheckout } from "../../../tools/checkout.ts";
import { type Command, commands } from "../src/commands.ts";
import { openPanel, type Panel } from "../src/panel.ts";

const run = promisify(execFile);
const deadlineMs = 25_000;

export const main = join(import.meta.dirname, "../main.ts");

type Heard = { readonly at: number; readonly what: string };

/** The sample app in a tab, and what its socket did, seen by the browser. */
export type App = {
  readonly page: Page;
  readonly heard: ReadonlyArray<Heard>;
  readonly shows: (status: string) => Promise<void>;
  readonly drags: () => Promise<void>;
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

export const eventually = (check: () => Promise<void> | void, timeout = deadlineMs) =>
  expect.poll(async () => {
    try {
      await check();

      return "good";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, { timeout, interval: 50 });

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");

  await once(probe, "listening");

  const { port } = parse(object({ port: number() }), probe.address());

  probe.close();
  await once(probe, "close");

  return port;
}

const bytesOf = (payload: string | Buffer): Uint8Array =>
  new Uint8Array(typeof payload === "string" ? Buffer.from(payload) : payload);

async function openApp(browser: Browser, address: string): Promise<App> {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  const heard: Array<Heard> = [];

  const note = (what: string): void => {
    heard.push({ at: performance.now(), what });
  };

  page.on("websocket", (socket) => {
    note("opened");
    socket.on("close", () => {
      note("closed");
    });
    socket.on("framesent", ({ payload }) => {
      const message = decodeClientMessage(bytesOf(payload));

      note(`sent ${message.ok ? message.value.kind.case : "?"}`);
    });
    socket.on("framereceived", ({ payload }) => {
      const message = decodeServerMessage(bytesOf(payload));

      note(`got ${message.ok ? message.value.kind.case : "?"}`);
    });
  });

  await page.goto(address);

  return {
    ...{ page, heard },
    shows: async (status) => {
      await eventually(async () => {
        expect(await page.locator("#status").textContent(), "the status").toBe(status);
      }).toBe("good");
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
    },
  };
}

/** The panel, the shipped server and a real browser, with a folder of their own. */
export async function withPanel(
  play: (scene: Scene) => Promise<void>,
  table: ReadonlyArray<Command> = commands,
): Promise<void> {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-panel-"));
  const port = await freePort();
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
        const database = new DatabaseSync(file, { readOnly: true });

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
  }
}
