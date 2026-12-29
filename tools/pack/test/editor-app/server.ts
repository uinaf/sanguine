import { Drawing } from "@sanguine.build/client/drawing";
import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";

await startLocalServer({
  canvases: [Drawing],
  port: Number(process.env["PORT"] ?? 4000),
  page: (server) =>
    createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
});
