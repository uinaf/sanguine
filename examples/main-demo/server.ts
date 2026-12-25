import { startLocalServer } from "@sanguine.build/server";
import { createServer } from "vite";

import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

await startLocalServer({
  canvases: [Plan],
  agents: [planner],
  port: Number(process.env["PORT"] ?? 4000),
  page: () =>
    createServer({
      ...{ root: import.meta.dirname, appType: "mpa" },
      server: { middlewareMode: true, hmr: false, ws: false },
    }),
});
