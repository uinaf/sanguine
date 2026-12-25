import {
  complain,
  describe,
  openLocalServer,
  say,
  tell,
  tellTime,
} from "@sanguine.build/server/inside";

import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";
import { pool } from "./pool.ts";

const { people } = await openLocalServer({
  ...{ canvases: [Plan], agents: [planner], page },
  port: Number(process.env["PORT"] ?? 4000),
  postgres: pool,
  ...{ report: tell, note: tellTime },
}).catch((error: unknown) => {
  if (Error.isError(error) && error.name === "Refusal") {
    complain(error.message);
    process.exit(1);
  }

  throw error;
});

say(describe({ canvases: [Plan.name], people, file: "Postgres", agents: [planner] }));
