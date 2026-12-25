import { join } from "node:path";

import { LocalServer, runMain } from "@sanguine.build/effect/server";
import { createServer } from "vite";

import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const root = join(import.meta.dirname, "..");

runMain(
  LocalServer.launch({
    canvases: [Plan],
    agents: [planner],
    port: Number(process.env["PORT"] ?? 4000),
    page: () =>
      createServer({
        ...{ root, appType: "mpa", cacheDir: join(root, "node_modules/.vite-effect") },
        resolve: { alias: { "../plan.ts": join(import.meta.dirname, "plan.ts") } },
        server: { middlewareMode: true, hmr: false, ws: false },
      }),
  }),
);
