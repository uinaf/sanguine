import { join } from "node:path";

import { build } from "vite";

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".wasm", "application/wasm"],
]);

export type File = { type: string; body: string | Uint8Array };

/** Builds the pages in memory. The keys are the paths that a browser asks for. */
export async function bundlePages(): Promise<Map<string, File>> {
  const root = join(import.meta.dirname, "page");

  const built = await build({
    root,
    configFile: false,
    logLevel: "warn",
    build: {
      ...{ write: false, target: "esnext" },
      rolldownOptions: {
        input: ["index.html", "board.html", "leave.html"].map((name) => join(root, name)),
      },
    },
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

  for (const [path, name] of [
    ["/", "/index.html"],
    ["/board", "/board.html"],
    ["/leave", "/leave.html"],
  ] as const) {
    const page = files.get(name);

    if (page === undefined) {
      throw new Error(`the build has no ${name}`);
    }

    files.set(path, page);
  }

  return files;
}
