import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import type { surface } from "@sanguine.build/client/editor";
import { onTestFinished } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

declare global {
  interface Window {
    board: ReturnType<typeof surface>;
  }
}

const site = "https://sanguine.build";

const html = `<link rel="stylesheet" href="/site.css" />
  <link rel="stylesheet" href="/canvas.css" />
  <body class="home canvas">
  <div id="studio" hidden><svg id="paper"></svg></div><p id="save"></p>
  <div id="controls"></div><button id="share"></button>
  <button id="undo"></button><button id="redo"></button>
  <div id="begin"><p id="agent-problem"></p><p id="happening"></p><button id="add-agent"></button><button id="pause-agent" hidden></button></div>
  <header>
    <div id="options" popover="auto"><button id="bring"></button></div>
    <button id="drawers" popovertarget="agents"></button>
    <ul id="agents" popover="auto"></ul>
  </header>
  <dialog id="bring-sheet"><code id="bring-setup"></code><button id="copy-setup"></button>
    <button id="connect-agent"></button><p id="connection"></p>
    <code id="bring-ask"></code><button id="copy-ask"></button></dialog>
  <aside class="notice" id="recovery" hidden>
    <strong id="pending"></strong><p id="reason" role="status"></p>
    <button id="send">Send again</button><button id="drop">Discard this change</button>
  </aside>
  <script type="importmap">{"imports":{
    "valibot": "/valibot",
    "@sanguine.build/client/browser": "/room.js",
    "@sanguine.build/client/drawing": "/drawing.js",
    "@sanguine.build/client/editor": "/client/editor.ts"
  }}</script>`;

/** The real editor and shared page with a room that the test controls. */
export async function openSharedPage(room: string, hasTouch = false) {
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch });

  await page.route(`${site}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === "/") {
      await route.fulfill({ contentType: "text/html", body: html });

      return;
    }

    if (path === "/site.css" || path === "/canvas.css") {
      await route.fulfill({
        contentType: "text/css",
        path: new URL(`../src${path}`, import.meta.url).pathname,
      });

      return;
    }

    const contentType = "text/javascript";

    if (path === "/room.js") {
      await route.fulfill({ contentType, body: room });

      return;
    }

    if (path === "/drawing.js") {
      const body = 'export { presence as presenceLimits } from "/client/drawing/limits.ts";';

      await route.fulfill({ contentType, body });

      return;
    }

    if (path === "/valibot") {
      await route.fulfill({
        contentType,
        path: new URL(import.meta.resolve("valibot")).pathname,
      });

      return;
    }

    const file = path.startsWith("/client/")
      ? new URL(
          `.${path.slice("/client".length)}`,
          import.meta.resolve("@sanguine.build/client/editor"),
        )
      : new URL(`../src${path}`, import.meta.url);

    await route.fulfill({
      contentType,
      body: stripTypeScriptTypes(await readFile(file, "utf8")),
    });
  });
  await page.goto(site);
  await page.addScriptTag({
    type: "module",
    content: `
      import { surface } from "@sanguine.build/client/editor";
      import { join } from "/drawing/shared.ts";
      const paper = document.querySelector("#paper");
      await join((callbacks) => (window.board = surface(paper, { ...callbacks, select() {}, zoom() {} })));
    `,
  });
  await page.waitForFunction(() => "board" in window || "openNow" in window);

  return page;
}
