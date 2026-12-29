import { Drawing, Stroke } from "@sanguine.build/client/drawing";
import { defineCanvas } from "@sanguine.build/core/define";
import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";

await startLocalServer({
  canvases: [Drawing, defineCanvas("second", { nodes: [Stroke] })],
  port: Number(process.env["PORT"] ?? 4000),
  page: (server) =>
    createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
});
