import { LocalServer, runMain } from "@sanguine.build/effect/server";
import { describe, openLocalServer, say, tell, tellTime } from "@sanguine.build/server/inside";
import { Effect } from "effect";
import pg from "pg";

import { toPromiseAgent } from "../../../packages/effect/src/agent.ts";
import { Plan } from "../effect/plan.ts";
import { planner } from "../effect/planner.ts";

const { DATABASE_URL: connectionString, PORT: port } = process.env;

if (connectionString === undefined) {
  runMain(LocalServer.launch({ canvases: [Plan], agents: [planner], port: Number(port) }));
} else {
  const agents = [await Effect.runPromise(toPromiseAgent(planner))];

  const { people } = await openLocalServer({
    ...{ canvases: [Plan], agents, port: Number(port) },
    ...{ postgres: new pg.Pool({ connectionString }), report: tell, note: tellTime },
  });

  say(describe({ canvases: [Plan.name], people, file: "Postgres", agents }));
}
