import {
  complain,
  describe,
  openLocalServer,
  say,
  tell,
  tellTime,
} from "@sanguine.build/server/inside";
import pg from "pg";

import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const connectionString = process.env["DATABASE_URL"];

if (!connectionString) {
  complain(
    "DATABASE_URL is not set. Name your database, for example: DATABASE_URL=postgres://localhost/plan npm run postgres",
  );
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString,
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000,
});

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
