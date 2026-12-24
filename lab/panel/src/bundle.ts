import { join } from "node:path";

import { build } from "vite";

export type File = { readonly type: string; readonly body: string | Uint8Array };

const types = new Map([
  ["html", "text/html; charset=utf-8"],
  ["js", "text/javascript; charset=utf-8"],
  ["css", "text/css; charset=utf-8"],
]);

/** Builds the page of the panel in memory. The keys are the paths that a browser asks for. */
export async function bundlePanel(): Promise<ReadonlyMap<string, File>> {
  const built = await build({
    ...{ root: join(import.meta.dirname, "../page"), base: "/panel/" },
    ...{ configFile: false, logLevel: "warn" },
    build: { write: false, target: "esnext" },
  });

  if (!("output" in built)) {
    throw new Error("the page of the panel did not build");
  }

  return new Map(
    built.output.map((file): [string, File] => [
      file.fileName === "index.html" ? "/panel" : `/panel/${file.fileName}`,
      {
        type: types.get(file.fileName.split(".").at(-1) ?? "") ?? "application/octet-stream",
        body: file.type === "chunk" ? file.code : file.source,
      },
    ]),
  );
}
