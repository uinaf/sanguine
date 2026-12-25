import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";

import { number, object, parse } from "valibot";

import { launchBrowser } from "../../launch.ts";

const types = new Map([
  [".html", "text/html"],
  [".js", "text/javascript"],
  [".mjs", "text/javascript"],
  [".wasm", "application/wasm"],
]);

export type Site = { readonly url: string; readonly close: () => Promise<void> };

/** Serves the files of a folder as they are, and 404 for everything else. */
export async function serveFolder(folder: string): Promise<Site> {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const path = join(folder, pathname.endsWith("/") ? `${pathname}index.html` : pathname);

    readFile(path).then(
      (body) => {
        response.setHeader("content-type", types.get(extname(path)) ?? "text/plain");
        response.end(body);
      },
      () => {
        response.writeHead(404).end();
      },
    );
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = parse(object({ port: number() }), server.address());

  return {
    url: `http://127.0.0.1:${port}/`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}

/** Opens the page in Chromium, and gives its title once it is no longer empty, without the port. */
export async function readTitle(url: string): Promise<string> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage();
    const problems: Array<string> = [];

    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => problems.push(message.text()));
    page.on("response", (response) => {
      if (!response.ok()) {
        problems.push(`${response.status()} for ${response.url()}`);
      }
    });
    await page.goto(url);

    try {
      await page.waitForFunction(() => document.title !== "", undefined, { timeout: 15_000 });
    } catch (error) {
      if (problems.length > 0) {
        return `the page failed: ${problems.join(", ")}`;
      }

      throw error;
    }

    return (await page.title()).replaceAll(new URL(url).origin, "");
  } finally {
    await browser.close();
  }
}
