import { join } from "node:path";
import { startLocalServer } from "../../packages/server/src/start.ts";
import { Drawing } from "../page/stroke.ts";
import { buildPage, pageFile } from "./page-files.ts";

const files = await buildPage(join(import.meta.dirname, "../page"), "strokes.ts");

await startLocalServer({
  canvases: [Drawing],
  page: async () => ({
    middlewares(request, response) {
      const { status, contentType, body } = pageFile(files, request.url ?? "");
      response.writeHead(status, { "Content-Type": contentType });
      response.end(body);
    },
    close: async () => {},
  }),
  people: [{ name: "Ann" }, { name: "Ben" }],
  port: Number(process.env["PORT"]),
});
