import type { WebSocketRoute } from "playwright";
import { afterEach, expect, test } from "vite-plus/test";

import { launchBrowser } from "../../tools/launch.ts";
import { newSilence } from "../page/silence.ts";
import { cleanUp, later, newLab } from "./lab.ts";

afterEach(cleanUp);

const you = { id: "ann", agent: undefined };

test("a page is silent from its first failed attempt until a server has answered", () => {
  const listen = newSilence();

  const heard: Array<Parameters<typeof listen>[0]> = [
    { connection: "hello", you: undefined },
    { connection: "offline", you: undefined },
    { connection: "hello", you: undefined },
    { connection: "hello", you },
    { connection: "live", you },
    { connection: "offline", you },
  ];

  expect(heard.map((each) => listen(each))).toEqual([false, true, true, false, false, false]);
});

function hurry(): void {
  const wait = globalThis.setTimeout;

  Math.random = () => 0;
  Object.defineProperty(globalThis, "setTimeout", {
    value: (run: () => void, ms = 0) => wait(run, ms === 10_000 ? 200 : ms),
  });
}

function watch(): void {
  const shown: Array<string> = [];

  Object.assign(globalThis, { shown });
  new MutationObserver(() => {
    const status = document.querySelector("#status")?.textContent;

    if (status !== undefined && status !== shown.at(-1)) {
      shown.push(status);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

test.each(["/", "/board"])(
  "%s goes on saying that there is no connection while its server takes each one and never answers",
  { timeout: 60_000 },
  async (path) => {
    const lab = await newLab();

    await lab.start();

    const browser = await launchBrowser();

    later(() => browser.close());

    const page = await browser.newPage();
    const taken: Array<WebSocketRoute> = [];
    let answers = false;

    await page.addInitScript(hurry);
    await page.addInitScript(watch);
    await page.routeWebSocket(/canvas$/u, (socket) => {
      taken.push(socket);

      if (answers) {
        socket.connectToServer();
      }
    });
    await page.goto(`http://127.0.0.1:${lab.port}${path}`);
    await expect.poll(() => taken.length, { timeout: 20_000 }).toBeGreaterThan(5);

    expect(await page.evaluate("shown")).toEqual([
      "Loading",
      "Loading the canvas",
      "Loading the canvas. No connection",
    ]);
    answers = true;
    await expect
      .poll(() => page.textContent("#status"), { timeout: 20_000 })
      .toBe("Nothing to save");
  },
);
