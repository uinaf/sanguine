import { LocalServer, runMain } from "@sanguine.build/effect/server";

import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

runMain(
  LocalServer.launch({
    ...{ canvases: [Plan], agents: [planner], page },
    port: Number(process.env["PORT"] ?? 4000),
  }),
);
