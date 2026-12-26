import { onPostgres } from "@sanguine.build/effect/inside";
import { LocalServer, runMain } from "@sanguine.build/effect/server";
import pg from "pg";

import { Plan } from "../effect/plan.ts";
import { page } from "../effect/page.ts";
import { effectAgent, standsAfter } from "./standing.ts";

const { DATABASE_URL: connectionString, PORT: port } = process.env;

const options = {
  ...{ canvases: [Plan] as const, agents: [effectAgent], port: Number(port) },
  ...(standsAfter < Infinity && { page }),
};

runMain(
  LocalServer.launch(
    connectionString === undefined
      ? options
      : onPostgres(options, new pg.Pool({ connectionString })),
  ),
);
