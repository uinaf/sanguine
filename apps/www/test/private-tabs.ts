import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { launchBrowser } from "../../../tools/launch.ts";
import type { openDevice } from "../src/room/device.ts";

declare const startDevice: typeof openDevice;

export async function visit(cleanup: AsyncDisposableStack) {
  const browser = cleanup.use(await launchBrowser());
  const context = await browser.newContext();
  await context.route("https://sanguine.build/**", async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === "/") {
      await route.fulfill({
        contentType: "text/html",
        body: `<script type="importmap">{"imports":{"valibot":"/valibot","@sanguine.build/client/editor":"/editor.ts"}}</script>
          <script type="module">import {openDevice} from "/room/device.ts"; window.startDevice = openDevice;</script>`,
      });

      return;
    }

    if (path === "/valibot") {
      await route.fulfill({
        contentType: "text/javascript",
        path: new URL(import.meta.resolve("valibot")).pathname,
      });

      return;
    }

    const file = path.startsWith("/editor")
      ? new URL(`.${path}`, import.meta.resolve("@sanguine.build/client/editor"))
      : new URL(`../src${path}`, import.meta.url);

    await route.fulfill({
      contentType: "text/javascript",
      body: stripTypeScriptTypes(await readFile(file, "utf8")),
    });
  });

  return async () => {
    const page = await context.newPage();
    await page.goto("https://sanguine.build/");
    await page.evaluate(async () => {
      Object.assign(window, { device: await startDevice() });
    });

    return page;
  };
}
