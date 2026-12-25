import { describe, openLocalServer, say, tell, tellTime } from "@sanguine.build/server/inside";
import pg from "pg";

import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const pool = new pg.Pool({
  connectionString: process.env["DATABASE_URL"],
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000,
});

const { url } = await openLocalServer({
  ...{ canvases: [Plan], agents: [planner], page },
  port: Number(process.env["PORT"] ?? 4000),
  place: { postgres: pool },
  ...{ report: tell, note: tellTime },
});

say(describe({ canvases: [Plan.name], url, file: "Postgres", agents: [planner] }));
