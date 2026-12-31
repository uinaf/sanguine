import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";

import { Festival } from "./design.ts";
import { stylist } from "./stylist.ts";

await startLocalServer({
  canvases: [Festival],
  agents: [stylist],
  people: [{ name: "Ada" }, { name: "Bo" }],
  port: Number(process.env["PORT"] ?? 4200),
  page: (server) =>
    createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
});
