import { onPostgres } from "@sanguine.build/effect/inside";
import { LocalServer, runMain } from "@sanguine.build/effect/server";
import pg from "pg";

import { Plan } from "../effect/plan.ts";
import { planner } from "../effect/planner.ts";

const { DATABASE_URL: connectionString, PORT: port } = process.env;
const options = { canvases: [Plan] as const, agents: [planner], port: Number(port) };

runMain(
  LocalServer.launch(
    connectionString === undefined
      ? options
      : onPostgres(options, new pg.Pool({ connectionString })),
  ),
);
