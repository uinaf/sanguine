import { once } from "node:events";

import { quietQuestion } from "@sanguine.build/proto/quiet";
import type { Page } from "playwright";
import { object, number, parse } from "valibot";
import { afterEach, expect, test } from "vite-plus/test";
import { type RawData, WebSocket as Upstream, WebSocketServer } from "ws";

import { launchBrowser } from "../../tools/launch.ts";
import { patience } from "../../packages/client/src/budget.ts";
import { cleanUp, type Lab, later, newLab } from "./lab.ts";

const goodbyes = [1000, 1001, 1005];

afterEach(cleanUp);

async function newHost(lab: Lab) {
  const host = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  const codes: Array<number | "open"> = [];
  const pages: Array<Upstream> = [];
  const state = { silenceFirst: false, asked: 0 };

  later(() => {
    for (const page of host.clients) {
      page.terminate();
    }

    host.close();
  });
  host.on("connection", (page) => {
    const index = codes.push("open") - 1;
    const early: Array<[data: RawData, isBinary: boolean]> = [];

    const server = new Upstream(`ws://127.0.0.1:${lab.port}/canvas`, {
      origin: `http://127.0.0.1:${lab.port}`,
    });

    pages.push(page);
    server.on("error", () => {});
    server.on("open", () => {
      for (const [data, isBinary] of early.splice(0)) {
        server.send(data, { binary: isBinary });
      }
    });
    server.on("message", (data, isBinary) => {
      if (index !== 0 || !state.silenceFirst) {
        page.send(data, { binary: isBinary });
      }
    });
    page.on("message", (data, isBinary) => {
      if (!isBinary && String(data) === quietQuestion) {
        state.asked += 1;
      }

      if (server.readyState === Upstream.OPEN) {
        server.send(data, { binary: isBinary });
      } else {
        early.push([data, isBinary]);
      }
    });
    page.on("close", (code) => {
      codes[index] = code;
      server.terminate();
    });
  });
  await once(host, "listening");

  return { ...parse(object({ port: number() }), host.address()), codes, pages, state };
}

async function openPage() {
  const lab = await newLab();
  const browser = await launchBrowser();

  later(() => browser.close());
  await lab.start();

  const host = await newHost(lab);
  const page = await browser.newPage();

  const now = Date.now();

  await page.clock.install({ time: new Date(now - 60_000) });
  await page.clock.pauseAt(new Date(now));
  await page.addInitScript((port) => {
    globalThis.WebSocket = class extends WebSocket {
      constructor() {
        super(`ws://127.0.0.1:${port}`);
      }
    };
  }, host.port);
  await page.goto(`http://127.0.0.1:${lab.port}/leave`);
  await page.locator("#open").click();
  await says(page, "live");

  return { page, host };
}

const says = (page: Page, wanted: string): Promise<void> =>
  expect.poll(() => page.locator("#status").innerText(), { timeout: 15_000 }).toBe(wanted);

async function hearsNothing({ page, host }: Awaited<ReturnType<typeof openPage>>) {
  const { asked } = host.state;

  host.state.silenceFirst = true;
  await page.clock.fastForward(patience.quietMs);
  await expect.poll(() => host.state.asked).toBe(asked + 1);
  await page.clock.fastForward(patience.answerMs);
}

test("a real socket tells the retry of a page from its goodbye", { timeout: 60_000 }, async () => {
  const opened = await openPage();
  const { page, host } = opened;

  await hearsNothing(opened);
  await expect.poll(() => host.codes[0]).not.toBe("open");
  expect(host.codes[0]).toBe(4000);
  await page.clock.fastForward(patience.longestPauseMs);
  await says(page, "live");
  expect(host.codes).toEqual([4000, "open"]);

  await page.locator("#leave").click();
  await expect.poll(() => host.codes[1]).toBe(1005);

  await page.locator("#open").click();
  await says(page, "live");
  await page.goto("about:blank");
  await expect.poll(() => host.codes[2]).toBe(1001);
});

test(
  "the close of a retry that arrives after its page is back is no goodbye",
  { timeout: 60_000 },
  async () => {
    const opened = await openPage();
    const { page, host } = opened;

    host.state.silenceFirst = true;
    await page.clock.fastForward(patience.quietMs);
    await expect.poll(() => host.state.asked).toBe(1);
    host.pages[0]?.pause();
    await page.clock.fastForward(patience.answerMs);
    await says(page, "offline");
    await page.clock.fastForward(patience.longestPauseMs);
    await says(page, "live");
    expect(host.codes).toEqual(["open", "open"]);
    host.pages[0]?.resume();
    await expect.poll(() => host.codes[0]).not.toBe("open");
    expect(goodbyes).not.toContain(host.codes[0]);
    expect(host.codes[1]).toBe("open");
  },
);
