import { join } from "node:path";
import { build } from "vite";

export async function buildPage(root: string, entry: string) {
  const built = await build({
    ...{ root, configFile: false, logLevel: "warn" },
    build: {
      ...{ write: false, target: "esnext" },
      rolldownOptions: { input: join(root, entry), output: { entryFileNames: "main.js" } },
    },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  return new Map(
    built.output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
}

export function pageFile(files: Awaited<ReturnType<typeof buildPage>>, path: string) {
  if (path === "/") {
    return {
      status: 200,
      contentType: "text/html",
      body: '<script type="module" src="/main.js"></script>',
    };
  }

  const contentType = path.endsWith(".js") ? "text/javascript" : "application/wasm";
  const body = files.get(path);

  return { status: body === undefined ? 404 : 200, contentType, body: body ?? "" };
}
