import { LocalServer, runMain } from "@sanguine.build/effect/server";
import { createServer } from "vite";

import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

runMain(
  LocalServer.launch({
    canvases: [Plan],
    agents: [planner],
    port: Number(process.env["PORT"] ?? 4000),
    page: (server) =>
      createServer({ appType: "mpa", server: { middlewareMode: true, ws: { server } } }),
  }),
);
