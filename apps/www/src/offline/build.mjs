import { createHash } from "node:crypto";
import { copyFile, readFile, writeFile } from "node:fs/promises";

const hash = (bytes) => createHash("sha256").update(bytes).digest("base64");

export function offline({ retire = false, shared = false } = {}) {
  const imports = new Map();

  return {
    name: "offline-canvas",
    hooks: {
      "astro:config:setup"({ updateConfig }) {
        if (retire) {
          return;
        }

        updateConfig({
          vite: {
            plugins: [
              {
                name: "canvas-imports",
                generateBundle(_, bundle) {
                  for (const item of Object.values(bundle)) {
                    if (item.type === "chunk" && item.fileName.startsWith("_astro/")) {
                      imports.set(item.fileName, {
                        imports: [
                          ...item.imports,
                          ...(shared
                            ? [...item.viteMetadata.importedAssets].filter((file) =>
                                file.endsWith(".wasm"),
                              )
                            : []),
                        ],
                        dynamic: item.dynamicImports,
                      });
                    }
                  }
                },
              },
            ],
          },
        });
      },
      async "astro:build:done"({ dir }) {
        const target = new URL("offline.js", dir);

        if (retire) {
          await copyFile(new URL("./retire.js", import.meta.url), target);

          return;
        }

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

        const manifest = { [shared ? "/offline-shell.html" : "/"]: hash(html) };

        if (shared) {
          await writeFile(new URL("offline-shell.html", dir), html);
        }

        for (const file of files) {
          if (!/^(?:_astro\/[\w.-]+\.(?:js|css|png|wasm)|fonts\/[\w.-]+\.woff2)$/u.test(file)) {
            throw new Error(`Unexpected canvas asset: ${file}`);
          }

          const bytes = await readFile(new URL(file, dir));
          manifest[`/${file}`] = hash(bytes);

          if (file.endsWith(".js")) {
            const chunk = imports.get(file);

            if (!chunk) {
              throw new Error(`No build graph for ${file}`);
            }

            if (chunk.dynamic.length) {
              throw new Error(`Dynamic imports are not supported by the offline canvas: ${file}`);
            }

            for (const dependency of chunk.imports) {
              files.add(dependency);
            }
          }

          if (file.endsWith(".css")) {
            fonts(bytes.toString());
          }
        }

        const worker = await readFile(new URL("./worker.js", import.meta.url), "utf8");

        if (shared && !Object.keys(manifest).some((url) => url.endsWith(".wasm"))) {
          throw new Error("Missing drawing core in the offline shell");
        }

        const body = `self.sanguineManifest = ${JSON.stringify(manifest)};\n${worker}`;
        await writeFile(target, `self.sanguineVersion = "${hash(body)}";\n${body}`);
      },
    },
  };
}
