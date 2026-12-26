import { type LocalServerOptions, startLocalServer } from "@sanguine.build/server";
import { describe, openLocalServer, say, tell, tellTime } from "@sanguine.build/server/inside";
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

if (connectionString === undefined) {
  await startLocalServer(options);
} else {
  const { people } = await openLocalServer({
    ...{ ...options, postgres: new pg.Pool({ connectionString }) },
    ...{ report: tell, note: tellTime },
  });

  say(describe({ canvases: [Plan.name], people, file: "Postgres", agents: [promiseAgent] }));
}
