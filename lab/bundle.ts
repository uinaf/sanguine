import { join } from "node:path";

import { build } from "vite";

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
]);

export type File = { type: string; body: string | Uint8Array };

/** Builds the page in memory. The keys are the paths that a browser asks for. */
export async function bundlePage(): Promise<Map<string, File>> {
  const built = await build({
    root: join(import.meta.dirname, "page"),
    configFile: false,
    logLevel: "warn",
    build: { write: false, target: "esnext" },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  const files = new Map(
    built.output.map((file): [string, File] => {
      const ending = /\.[a-z]+$/u.exec(file.fileName)?.[0] ?? "";

      return [
        `/${file.fileName}`,
        {
          type: types.get(ending) ?? "application/octet-stream",
          body: file.type === "chunk" ? file.code : file.source,
        },
      ];
    }),
  );

  const index = files.get("/index.html");

  return index === undefined ? files : files.set("/", index);
}
