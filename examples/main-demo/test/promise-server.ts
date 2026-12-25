import { type LocalServerOptions, startLocalServer } from "@sanguine.build/server";
import { describe, openLocalServer, say, tell, tellTime } from "@sanguine.build/server/inside";
import pg from "pg";

import { Plan } from "../plan.ts";
import { planner } from "../planner.ts";

const { DATABASE_URL: connectionString, PORT: port } = process.env;

const options = {
  canvases: [Plan],
  agents: [planner],
  port: Number(port),
} satisfies LocalServerOptions;

if (connectionString === undefined) {
  await startLocalServer(options);
} else {
  const { people } = await openLocalServer({
    ...{ ...options, postgres: new pg.Pool({ connectionString }) },
    ...{ report: tell, note: tellTime },
  });

  say(describe({ canvases: [Plan.name], people, file: "Postgres", agents: [planner] }));
}
