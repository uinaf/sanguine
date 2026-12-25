import { onPostgres } from "@sanguine.build/effect/inside";
import { LocalServer, runMain } from "@sanguine.build/effect/server";

import { pool } from "../pool.ts";
import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const port = Number(process.env["PORT"] ?? 4000);

runMain(LocalServer.launch(onPostgres({ canvases: [Plan], agents: [planner], page, port }, pool)));
