import { Drawing, Stroke } from "@sanguine.build/client/drawing";
import { defineCanvas } from "@sanguine.build/core/define";
import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";

import { Board } from "./board.ts";

await startLocalServer({
  canvases: [Drawing, Board, defineCanvas("second", { nodes: [Stroke] })],
  port: Number(process.env["PORT"] ?? 4000),
  page: (server) =>
    createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
});
