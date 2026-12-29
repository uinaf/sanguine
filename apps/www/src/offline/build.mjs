import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const hash = (bytes) => createHash("sha256").update(bytes).digest("base64");

export function offline() {
  const imports = new Map();
  return {
    name: "private-canvas",
    hooks: {
      "astro:config:setup"({ updateConfig }) {
        updateConfig({
          vite: {
            plugins: [
              {
                name: "canvas-imports",
                generateBundle(_, bundle) {
                  for (const item of Object.values(bundle)) {
                    if (item.type === "chunk" && item.fileName.startsWith("_astro/")) {
                      imports.set(item.fileName, item.imports);
                    }
                  }
                },
              },
            ],
          },
        });
      },
      async "astro:build:done"({ dir }) {
        const html = await readFile(new URL("index.html", dir), "utf8");
        const files = new Set();
        function fonts(css) {
          for (const match of css.matchAll(/url\(["']?\/(fonts\/[\w.-]+\.woff2)["']?\)/gu)) {
            files.add(match[1]);
          }
        }
        fonts(html);
        for (const match of html.matchAll(
          /<(?:link|script|img)\b[^>]*?\b(?:src|href)="\/(_astro\/[\w.-]+)"/gu,
        )) {
          files.add(match[1]);
        }
        const manifest = { "/": hash(html) };
        // Follow only the homepage entry points. Other pages share some chunks.
        for (const file of files) {
          if (!/^(?:_astro\/[\w.-]+\.(?:js|css|png)|fonts\/[\w.-]+\.woff2)$/u.test(file)) {
            throw new Error(`Unexpected canvas asset: ${file}`);
          }
          const bytes = await readFile(new URL(file, dir));
          manifest[`/${file}`] = hash(bytes);
          if (file.endsWith(".js")) {
            if (!imports.has(file)) {
              throw new Error(`No build graph for ${file}`);
            }
            for (const dependency of imports.get(file)) {
              files.add(dependency);
            }
          }
          if (file.endsWith(".css")) {
            fonts(bytes.toString());
          }
        }
        const worker = await readFile(new URL("./worker.js", import.meta.url), "utf8");
        const body = `const manifest = ${JSON.stringify(manifest)};\n${worker}`;
        await writeFile(new URL("offline.js", dir), `const version = "${hash(body)}";\n${body}`);
      },
    },
  };
}
