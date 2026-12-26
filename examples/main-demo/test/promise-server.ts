import { postgres } from "@sanguine.build/journal/postgres";
import { type LocalServerOptions, startLocalServer } from "@sanguine.build/server";
import pg from "pg";

import { Plan } from "../plan.ts";
import { page } from "../page.ts";
import { promiseAgent, standsAfter } from "./standing.ts";

const { DATABASE_URL: connectionString, PORT: port } = process.env;

const options = {
  canvases: [Plan],
  agents: [promiseAgent],
  port: Number(port),
  ...(standsAfter < Infinity && { page }),
} satisfies LocalServerOptions;

await startLocalServer(
  connectionString === undefined
    ? options
    : { ...options, storage: postgres(new pg.Pool({ connectionString })) },
);
