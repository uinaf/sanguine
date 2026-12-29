import { mkdir, mkdtempDisposable, readFile, readdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { build } from "astro";
import type { Page } from "playwright";

export async function siteFolder() {
  const root = resolve(import.meta.dirname, "../../../.sanguine");
  await mkdir(root, { recursive: true });

  return mkdtempDisposable(join(root, "rehearsal-"));
}

export async function site(outDir: string, mode: "private" | "shared" | "offline" = "shared") {
  const root = resolve(import.meta.dirname, "..");
  const entry = resolve(root, "../../lab/multi", mode === "offline" ? "offline.ts" : "page.ts");
  await build({
    root,
    outDir,
    logLevel: "error",
    ...(mode !== "private" && {
      configFile:
        mode === "offline" ? "test/shared-offline.config.mjs" : "test/rehearsal.config.mjs",
      vite: {
        define: { "import.meta.env.REHEARSE_SHARED": "true" },
        resolve: { alias: [{ find: "../canvas.ts", replacement: entry }] },
      },
    }),
  });
  const html = await readFile(join(outDir, "index.html"), "utf8");
  const assets = new Map<string, { contentType: string; body: Uint8Array }>();

  if (mode === "offline") {
    assets.set("/offline-shell.html", {
      contentType: "text/html; charset=utf-8",
      body: await readFile(join(outDir, "offline-shell.html")),
    });
  }

  assets.set("/offline.js", {
    contentType: "text/javascript",
    body: await readFile(join(outDir, "offline.js")),
  });

  const types = new Map([
    [".css", "text/css"],
    [".js", "text/javascript"],
    [".png", "image/png"],
    [".woff2", "font/woff2"],
    [".wasm", "application/wasm"],
  ]);

  for (const folder of ["_astro", "fonts"]) {
    for (const name of await readdir(join(outDir, folder))) {
      const contentType = types.get(extname(name));

      if (contentType) {
        assets.set(`/${folder}/${name}`, {
          contentType,
          body: await readFile(join(outDir, folder, name)),
        });
      }
    }
  }

  return { html, assets };
}

export async function joinRoom(page: Page, url: string) {
  await page.goto(url);
  const label = page.locator('#save[data-writer^="Visitor-"]');
  await label.waitFor();

  return label.getAttribute("data-writer");
}
