import { startLocalServer } from "@sanguine.build/server";

import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

await startLocalServer({
  canvases: [Plan],
  agents: [planner],
  port: Number(process.env["PORT"] ?? 4000),
  page,
});
